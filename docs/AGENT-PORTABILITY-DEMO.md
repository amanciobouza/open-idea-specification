# One idea, multiple agents: demonstration protocol

Status: proposed experiment; no results claimed.

Use the same version of `examples/address-book/IDEA.md` with three coding agents (for example Codex, Claude Code and OpenCode), in separate clean workspaces. Provide identical supporting OIS files if required, the same initial prompt and comparable time budgets. Treat downloaded content as untrusted and do not grant unnecessary permissions.

Prompt: Implement the supplied idea. Identify ambiguities, state assumptions, and provide tests mapped to its acceptance criteria. Do not silently change requirements.

Record the idea commit, agent and model versions, prompts, tool permissions, environment, elapsed time, manual interventions and resulting repository commits. Evaluate each acceptance criterion independently, including failures and security concerns. Report portability separately from implementation quality. Do not claim equivalent implementations or agent conformance without evidence.

Publish a comparison and reproducible links only after running the experiment.
