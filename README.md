# Open Idea Specification (OIS)

**Open source is about sharing code. Open ideas are about sharing what to build.**

Ideas are portable. Ideas are composable. Ideas evolve.

AI coding agents can turn specifications into software. Yet ideas are often trapped in chat histories, proprietary tools or informal documents. OIS proposes a portable, versioned format for sharing the intent, requirements and acceptance criteria behind an implementation — independently of the agent, language or platform.

OIS is a proposed open standard for describing, sharing, composing and evolving ideas across humans, AI agents and implementation platforms. Its primary artifact is `IDEA.md`: YAML front matter and a Markdown specification. It is independent of any registry or implementation runtime.

## Why OIS?

- **Portable:** take an idea from one agent or implementation platform to another.
- **Composable:** reuse versioned ideas as dependencies.
- **Evolvable:** publish new versions or fork ideas with provenance and attribution.
- **Open:** use the format without relying on a commercial marketplace.

## Quick start

1. Copy [IDEA.template.md](IDEA.template.md) into a new project as `IDEA.md`.
2. Give your idea a unique HTTPS identifier, a version and an appropriate license. Describe its vision, requirements and acceptance criteria.
3. Give the file to your preferred coding agent as input. Review its proposed implementation against the acceptance criteria; do not assume compliance or identical results.

Explore the legacy [address book](examples/address-book) and [composable CRM](examples/simple-crm) examples to see how OIS 1.0 interoperates with 0.1 content.

For local validation with the Python reference SDK, clone this repository and run in a Python 3.10+ virtual environment:

```bash
python -m pip install .
ois init my-idea --id https://example.org/ideas/my-idea
ois validate my-idea
```

Use an identifier under your control before publishing. New drafts use the 1.0 format by default; existing 0.1 packages are still readable.

See the [Python SDK guide](docs/PYTHON-SDK.md) for packaging, dependency resolution and trust limitations.

## One idea, multiple implementations

```mermaid
flowchart TD
    A[IDEA.md] --> B[Coding agent A]
    A --> C[Coding agent B]
    A --> D[Coding agent C]
    B --> E[Implementation A]
    C --> F[Implementation B]
    D --> G[Implementation C]
```

This is the intended portability model, not a claim of tested interoperability across commercial agents. See the [demonstration protocol](docs/AGENT-PORTABILITY-DEMO.md) to reproduce and evaluate it.

## Get involved

Try the template, report friction or propose a concrete interoperability use case through [GitHub Issues](https://github.com/amanciobouza/open-idea-specification/issues). See [CONTRIBUTING.md](CONTRIBUTING.md) for the current contribution process and [ROADMAP.md](ROADMAP.md) for proposed milestones.

If your project uses an OIS idea as input, you can link back using this voluntary attribution badge (not a certification):

```markdown
[![Built from an Open Idea](https://img.shields.io/badge/Built%20from%20an%20Open%20Idea-OIS-blue)](https://github.com/amanciobouza/open-idea-specification)
```

## Status and technical resources

Read the [OIS 1.0 specification](OIS-v1.0.md), [conformance profile](docs/OIS-1.0-CONFORMANCE.md), [compatibility policy](docs/COMPATIBILITY.md), and reference SDK guides for [Python](docs/PYTHON-SDK.md) and [TypeScript / Workers](docs/TYPESCRIPT-SDK.md). The [0.1 specification](OIS-v0.1.md) remains available for legacy documents.

See [GitHub Releases](https://github.com/amanciobouza/open-idea-specification/releases) for the latest published version. Release candidates and untagged commits are not stable releases. See the [changelog](CHANGELOG.md) and [release checklist](docs/RELEASE.md).

Related platform: https://ideaasaservice.com (planned).

## Licensing

- Specification and documentation: [CC BY 4.0](LICENSES/CC-BY-4.0.txt).
- SDKs, CLI, schemas, tests and Agent Skill: [Apache 2.0](LICENSES/Apache-2.0.txt).
- Idea template and technical examples: [CC0 1.0](LICENSES/CC0-1.0.txt).

See [LICENSE](LICENSE) for the scope and attribution. Independently authored ideas declare their own license.
