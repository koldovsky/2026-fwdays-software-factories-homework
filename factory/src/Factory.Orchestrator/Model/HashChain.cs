using System.Globalization;
using System.Text;

namespace Factory.Model;

/// <summary>
/// Appends and checks the hash-chained history in run.json. The hash input is a fixed,
/// length-prefixed text form, so it does not depend on how a JSON serializer formats the entry.
/// </summary>
public static class HashChain
{
    public const string Genesis = "genesis";

    public static HistoryEntry Append(List<HistoryEntry> history, string type, IReadOnlyDictionary<string, string?>? data = null, DateTimeOffset? at = null)
    {
        var entry = new HistoryEntry
        {
            Seq = history.Count + 1,
            At = (at ?? DateTimeOffset.UtcNow).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ss.fffZ", CultureInfo.InvariantCulture),
            Type = type,
            Prev = history.Count == 0 ? Genesis : history[^1].Hash,
        };
        if (data is not null)
        {
            foreach (var (key, value) in data)
            {
                if (value is not null)
                {
                    entry.Data[key] = value;
                }
            }
        }
        entry.Hash = Compute(entry);
        history.Add(entry);
        return entry;
    }

    public static string Compute(HistoryEntry entry)
    {
        var sb = new StringBuilder();
        Field(sb, entry.Seq.ToString(CultureInfo.InvariantCulture));
        Field(sb, entry.At);
        Field(sb, entry.Type);
        foreach (var (key, value) in entry.Data.OrderBy(kv => kv.Key, StringComparer.Ordinal))
        {
            Field(sb, key);
            Field(sb, value);
        }
        Field(sb, entry.Prev);
        return Hashing.Sha256(sb.ToString());

        static void Field(StringBuilder sb, string value) =>
            sb.Append(value.Length.ToString(CultureInfo.InvariantCulture)).Append(':').Append(value).Append(';');
    }

    /// <summary>Returns one message per problem; an empty list means the chain is intact.</summary>
    public static IReadOnlyList<string> Verify(IReadOnlyList<HistoryEntry> history)
    {
        var problems = new List<string>();
        var prev = Genesis;
        for (var i = 0; i < history.Count; i++)
        {
            var entry = history[i];
            if (entry.Seq != i + 1)
            {
                problems.Add($"Entry {i + 1}: sequence number is {entry.Seq}, expected {i + 1}.");
            }
            if (entry.Prev != prev)
            {
                problems.Add($"Entry {entry.Seq} ({entry.Type}): previous hash does not match entry {entry.Seq - 1}.");
            }
            var expected = Compute(entry);
            if (entry.Hash != expected)
            {
                problems.Add($"Entry {entry.Seq} ({entry.Type}): hash does not match its content.");
            }
            prev = entry.Hash;
        }
        return problems;
    }
}
