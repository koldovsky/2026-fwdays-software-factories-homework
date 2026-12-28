using System.Text.Json;

// Fixed replies for the offline panel and the HTTP tests. No production module knows this project.
internal static class CounterReplay
{
    public const string Description = "A tally counter web app";

    public static string Document(bool list, bool shared)
    {
        if (!list)
            return """
            {"requirements":[
              {"id":"R1","text":"Count clicks.","criteria":[{"id":"C1","text":"Add one per click."}]},
              {"id":"R2","text":"Clear the count.","criteria":[{"id":"C2","text":"Reset returns to zero."}]}
            ]}
            """;
        const string tasks = """
            {"tasks":[
              {"id":"shell","title":"Page skeleton","instructions":"Add the HTML and setup.","dependsOn":[],"criteria":[],"complexity":"Low","risk":"Low"},
              {"id":"add","title":"Count","instructions":"Wire up Add.","dependsOn":["shell"],"criteria":["C1"],"complexity":"Medium","risk":"Low"},
              {"id":"clear","title":"Clear","instructions":"Wire up Reset.","dependsOn":["add"],"criteria":["C2"],"complexity":"Low","risk":"High"}
            ]}
            """;
        return shared ? tasks.Replace("""["add"],"criteria":["C2"]""", """[],"criteria":["C1","C2"]""") : tasks;
    }

    public static string Script(string key) => key switch
    {
        "shell" => """
            write index.html <!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Tally</title><link rel="stylesheet" href="style.css">
            write index.html <main><h1>Tally</h1><output id="count" aria-label="Count">0</output><button id="add">Add</button><button id="clear">Reset</button></main><script src="counter.js"></script></html>
            write style.css body{margin:0;min-height:100svh;display:grid;place-items:center;background:#f8f6ed;color:#173c36;font:1rem system-ui}main{text-align:center}h1{font-size:1.5rem;letter-spacing:-.04em}output{display:block;font:600 clamp(6rem,22vw,11rem)/1.2 system-ui;margin:1rem 0 2rem}button{border:0;border-radius:2rem;color:#fff;background:#176451;padding:.85rem 2rem;font:600 1rem system-ui;cursor:pointer}button+button{background:#e2e8de;color:inherit;margin-left:.75rem}button:hover{filter:brightness(.92)}
            write counter.js const count = document.querySelector('#count')
            write factory-setup.json {"checks":["node --check counter.js","git grep -q Tally -- index.html"]}
            commit skeleton
            """,
        "add" => """
            write counter.js document.querySelector('#add').onclick = () => count.value++
            commit count
            """,
        "clear" => """
            write counter.js document.querySelector('#clear').onclick = () => count.value = 0
            commit reset
            """,
        _ => throw new InvalidOperationException("Unknown counter task.")
    };

    public static string Draft(bool shared)
    {
        const string harness = """
            const count = {value:0}, add = {}, clear = {}
            global.document = {querySelector:id => ({'#count':count,'#add':add,'#clear':clear})[id]}
            require('./counter.js')
            add.onclick()
            """;
        var checks = new[]
        {
            new { requirement = "C1 · Add one per click.", command = "node {script}", extension = "cjs",
                script = harness + "\nadd.onclick(); if (count.value !== 2) process.exit(1)" },
            new { requirement = "C2 · Reset returns to zero.", command = "node {script}", extension = "cjs",
                script = harness + "\nclear.onclick(); if (count.value !== 0) process.exit(1)" }
        };
        return JsonSerializer.Serialize(new { checks = shared ? checks[..1] : checks });
    }
}
