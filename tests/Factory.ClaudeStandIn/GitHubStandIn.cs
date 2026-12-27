using System.Text.Json;
using System.Text.Json.Nodes;

// Stands in for `gh pr`. The pull requests live in a file in the folder it is started in, where a test can close
// or merge one as a person would on GitHub. It opens no real pull request and reaches no network.
internal static class GitHubStandIn
{
    private const string File = "pull-requests.json";

    public static int Run(string[] args)
    {
        var requests = System.IO.File.Exists(File)
            ? JsonNode.Parse(System.IO.File.ReadAllText(File))!.AsArray() : [];
        string Value(string name) => args[Array.IndexOf(args, name) + 1];
        var repository = Value("--repo");
        switch (args[1])
        {
            case "list":
                Console.WriteLine(new JsonArray([.. requests.Where(r => (string)r!["repo"]! == repository &&
                    (string)r["head"]! == Value("--head") && (string)r["base"]! == Value("--base") &&
                    (string)r["state"]! == "OPEN").Select(r => r!.DeepClone())]).ToJsonString());
                return 0;
            case "view":
                var number = int.Parse(args[2]);
                Console.WriteLine(requests.Single(r => (int)r!["number"]! == number &&
                    (string)r["repo"]! == repository)!.ToJsonString());
                return 0;
            case "create":
                var created = requests.Count + 1;
                var url = $"https://github.example/{repository}/pull/{created}";
                requests.Add(new JsonObject
                {
                    ["number"] = created, ["url"] = url, ["state"] = "OPEN", ["repo"] = repository,
                    ["head"] = Value("--head"), ["base"] = Value("--base"), ["title"] = Value("--title"),
                    ["body"] = Value("--body")
                });
                System.IO.File.WriteAllText(File, requests.ToJsonString(new JsonSerializerOptions { WriteIndented = true }));
                Console.WriteLine(url);
                return 0;
            default:
                Console.Error.WriteLine("Unknown command.");
                return 1;
        }
    }
}
