# PR Review

A GitHub Copilot canvas for reviewing pull requests beside their code changes.

To install the canvas, ask Copilot: “Install the PR Review canvas from [github.com/dstello/pr-review](https://github.com/dstello/pr-review).”

- **Review:** a larger model explains the intent and reports risks with evidence and suggested fixes.
- **Code:** a smaller model explains each hunk. Findings appear beside the relevant lines.
- **Ask Copilot:** ask questions about the review, a finding, a hunk explanation, or a code line. The canvas adds context automatically.

Reviews, review chats, and finding chats default to Gemini 4 Neon. If Neon is unavailable, the canvas uses GPT-6.3 Astra when available. Inline notes, hunk chats, and line chats default to GPT-6 Luna.

Includes syntax highlighting, unified and split diffs, a collapsible file tree, stack navigation, and saved reviews. Settings control word wrap, models, and test-file visibility.

## Use

Requires the GitHub Copilot app with canvas extensions and an authenticated GitHub CLI (`gh`).
Ask Copilot to open a PR in the **PR Review** canvas. Choose models in Settings, then select **Analyze**.
The canvas does not post review comments to GitHub.

Reviews are local snapshots. If a conversation cannot be saved, keep the canvas open and select **Retry save**.

## Screenshots

### Review

![Review summary and findings beside the PR diff](docs/review.png)

### Code

![Hunk explanations beside the PR diff and file tree](docs/code.png)
