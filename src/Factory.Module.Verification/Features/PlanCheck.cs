using System.Text.Json;
using System.Text.Json.Serialization;
using Factory.Module.Verification.Contracts;
using static Factory.Infrastructure.Local.LocalRepository;
using static Factory.Module.Verification.Contracts.ApprovedPlan;

namespace Factory.Module.Verification.Features;

// Judge the committed tree, including any earlier attempts. Planning never executes a project's code.
internal static class PlanCheck
{
    private const string SpecificationFile = "factory-spec.json";
    private const string ListFile = "factory-tasks.json";

    internal static async Task<bool> UnchangedAsync(string repository, string approved, string sha, CancellationToken token)
    {
        RequireCommitId(approved);
        return await GitAsync(repository, token, "diff", "--no-ext-diff", "--no-textconv", "--name-only",
            approved, sha, "--", SpecificationFile, ListFile) == "";
    }

    internal static async Task<ApprovedPlan> ReadApprovedAsync(string repository, string sha, CancellationToken token)
    {
        RequireCommitId(sha);
        return new(await ReadAsync<Specification>(repository, sha, SpecificationFile, token),
            await ReadAsync<TaskList>(repository, sha, ListFile, token));
    }

    private static async Task<T> ReadAsync<T>(string repository, string sha, string name, CancellationToken token)
    {
        var body = await GitAsync(repository, token, "cat-file", "blob", $"{sha}:{name}");
        return JsonSerializer.Deserialize<T>(body.TrimStart('\uFEFF'), Json) ?? throw new JsonException();
    }

    private static readonly JsonSerializerOptions Json = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        RespectNullableAnnotations = true,
        RespectRequiredConstructorParameters = true,
        AllowDuplicateProperties = false,
        UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow
    };

    public static async Task<CheckResult> RunAsync(string repository, VerificationRequest request, CancellationToken token)
    {
        var list = request.Versions == CheckVersions.TaskListV2;
        var file = list ? ListFile : SpecificationFile;
        var sha = request.CandidateSha;
        var baseline = request.Plan!.BaseSha;
        var changed = await GitAsync(repository, token, "diff", "--no-ext-diff", "--no-renames", "--name-only",
            "-z", baseline, sha, "--");
        if (changed != file + "\0")
            return new(Verdict.Failed, $"Only {file} may change relative to {baseline}.");
        if (request.Plan.SpecificationSha is { } approved && approved != baseline &&
            await GitAsync(repository, token, "diff", "--no-ext-diff", "--name-only", approved, sha,
                "--", SpecificationFile) != "")
            return new(Verdict.Inconclusive, "The integration base no longer holds the approved specification.");
        var entry = await GitAsync(repository, token, "ls-tree", "-l", sha, "--", file);
        if (!entry.StartsWith("100644 blob ", StringComparison.Ordinal) ||
            !int.TryParse(entry.Split('\t')[0].Split(' ')[^1], out var size) || size > 256 * 1024)
            return new(Verdict.Failed, $"Commit {file} as a regular file of at most 256 KiB.");

        try
        {
            var specification = await ReadAsync<Specification>(repository, sha, SpecificationFile, token);
            var ids = new HashSet<string>();
            var criteria = new HashSet<string>();
            if (specification == null || specification.Requirements.Length == 0)
                return new(Verdict.Failed, "Supply at least one requirement.");
            foreach (var requirement in specification.Requirements)
            {
                if (requirement == null || !AddId(ids, requirement.Id) || Blank(requirement.Text))
                    return new(Verdict.Failed, "Each requirement needs a unique ID and text.");
                if (requirement.Criteria.Length == 0)
                    return new(Verdict.Failed, $"Requirement {requirement.Id} has no acceptance criterion.");
                foreach (var criterion in requirement.Criteria)
                    if (criterion == null || !AddId(criteria, criterion.Id) || Blank(criterion.Text))
                        return new(Verdict.Failed, "Each acceptance criterion needs a globally unique ID and text.");
            }
            if (!list)
                return new(Verdict.Passed, "SpecificationPassed");

            var tasks = await ReadAsync<TaskList>(repository, sha, ListFile, token);
            if (tasks == null || tasks.Tasks.Length == 0)
                return new(Verdict.Failed, "Supply at least one task.");
            var earlier = new HashSet<string>();
            var covered = new HashSet<string>();
            foreach (var item in tasks.Tasks)
            {
                if (item == null || Blank(item.Title) || Blank(item.Instructions))
                    return new(Verdict.Failed, "Each task needs a title and instructions.");
                if (!Rating(item.Complexity) || !Rating(item.Risk))
                    return new(Verdict.Failed, "Rate complexity and risk separately as Low, Medium or High.");
                if (item.DefaultModel is not (null or "Accept" or "Reject") ||
                    request.Plan.ModelVerdicts && item.DefaultModel == null ||
                    item.DefaultModel != null && string.IsNullOrWhiteSpace(item.ModelReason))
                    return new(Verdict.Failed, "Each task must Accept or Reject the default model in defaultModel " +
                        "and say why in modelReason.");
                // Each edge points backwards. This excludes cycles, including self-dependencies.
                if (!References(item.DependsOn, earlier))
                    return new(Verdict.Failed, "Each dependency must name a distinct earlier task.");
                if (!AddId(earlier, item.Id))
                    return new(Verdict.Failed, "Each task needs a unique ID.");
                if (!References(item.Criteria, criteria))
                    return new(Verdict.Failed, $"Task {item.Id} must reference distinct, approved criterion IDs.");
                covered.UnionWith(item.Criteria);
            }
            if (criteria.FirstOrDefault(id => !covered.Contains(id)) is { } missing)
                return new(Verdict.Failed, $"No task covers criterion {missing}.");
            return new(Verdict.Passed, "TaskListPassed");
        }
        catch (JsonException error)
        {
            return new(Verdict.Failed, $"Invalid {file} format at {error.Path}, line {error.LineNumber + 1}.");
        }
    }

    private static bool Blank(string value) => string.IsNullOrWhiteSpace(value);
    private static bool Rating(string value) => value is "Low" or "Medium" or "High";
    private static bool References(string[] ids, HashSet<string> allowed) =>
        ids.All(allowed.Contains) && ids.Distinct().Count() == ids.Length;
    private static bool AddId(HashSet<string> ids, string id) =>
        id.Length is > 0 and <= 64 && id.All(c => char.IsAsciiLetterOrDigit(c) || c is '-' or '_') && ids.Add(id);
}
