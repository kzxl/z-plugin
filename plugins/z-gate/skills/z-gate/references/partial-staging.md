# Partial Staging Around User Edits

Use when a file you changed also contains the user's own uncommitted edits (e.g. a local environment toggle) that must stay out of your commit. Interactive `git add -p` is unavailable to agents; build the staged blob directly instead.

## Steps

1. **Identify the user's hunk.** `git diff <file>` before your edits, or compare against your own change list. Done when you can state the exact line(s) that belong to the user.
2. **Build the staged content** from the working copy with only the user's hunk reverted to its `HEAD` text, written to a temp file. Preserve the original encoding and BOM.
   ```powershell
   $p = '<repo-relative path>'
   $content = [IO.File]::ReadAllText($p)
   $staged = $content.Replace('<user line as in working copy>', '<same line as in HEAD>')
   $tmp = [IO.Path]::GetTempFileName()
   [IO.File]::WriteAllText($tmp, $staged, (New-Object Text.UTF8Encoding($content.StartsWith([char]0xFEFF))))
   ```
3. **Write the blob into the index** without touching the working copy:
   ```powershell
   $hash = git hash-object -w --path $p $tmp
   git update-index --cacheinfo "100644,$hash,$p"
   Remove-Item $tmp
   ```
4. **Verify both sides.** Done when `git diff --cached <file>` shows only your changes and `git diff <file>` shows only the user's hunk.
5. Commit with an explicit file list. The user's edit stays uncommitted in the working copy.
