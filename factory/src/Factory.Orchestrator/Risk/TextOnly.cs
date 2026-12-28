using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.CSharp.Syntax;

namespace Factory.Risk;

/// <summary>
/// Tells a change of text from a change of code in a C# file: the two versions must be the same token for token,
/// where comments, documentation comments and the contents of string and character literals do not count.
/// Preprocessor directives count: a changed #if or #pragma is code.
/// </summary>
public static class TextOnly
{
    private static readonly CSharpParseOptions Options = new(LanguageVersion.Preview, DocumentationMode.Parse);

    public static bool IsTextOnly(string before, string after)
    {
        var a = Tokens(before);
        var b = Tokens(after);
        return a is not null && b is not null && a.SequenceEqual(b);
    }

    /// <summary>The code tokens of a file, with the contents of literals left out. Null when the file does not parse.</summary>
    private static List<(SyntaxKind Kind, string Text)>? Tokens(string text)
    {
        var tree = CSharpSyntaxTree.ParseText(text, Options);
        var root = tree.GetRoot();
        if (root.GetDiagnostics().Any(d => d.Severity == DiagnosticSeverity.Error))
        {
            return null;
        }
        var tokens = new List<(SyntaxKind, string)>();
        foreach (var token in root.DescendantTokens(descendIntoTrivia: true))
        {
            if (token.Parent?.AncestorsAndSelf().Any(n => n is DocumentationCommentTriviaSyntax) == true)
            {
                continue;
            }
            var kind = token.Kind();
            tokens.Add((kind, IsLiteralText(kind) ? "" : token.Text));
        }
        return tokens;
    }

    private static bool IsLiteralText(SyntaxKind kind) => kind is
        SyntaxKind.StringLiteralToken or
        SyntaxKind.CharacterLiteralToken or
        SyntaxKind.InterpolatedStringTextToken or
        SyntaxKind.SingleLineRawStringLiteralToken or
        SyntaxKind.MultiLineRawStringLiteralToken or
        SyntaxKind.Utf8StringLiteralToken or
        SyntaxKind.Utf8SingleLineRawStringLiteralToken or
        SyntaxKind.Utf8MultiLineRawStringLiteralToken;
}
