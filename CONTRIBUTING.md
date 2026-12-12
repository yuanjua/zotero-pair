# Contributing to Zotero Pair

Thank you for helping make Zotero Pair better!

## Before you start

- **Open an issue before you write a larger change.** Bug fixes and docs fixes can go straight to a pull request; for a new command, skill, endpoint or dependency, agree on the shape first so the work is not wasted.
- **Keep each pull request about one thing.** Leave unrelated cleanups and refactors for another one.

### Things we will (probably) not merge

- **Anything that makes users change a Zotero setting.** Zotero Pair works on Zotero's defaults; a change that needs a preference flipped should fix the cause instead.
- **Behaviour that belongs in a skill.** If an agent can be taught to do it with a `SKILL.md`, it does not need a new command.
- **Non-trivial changes without tests.**
- **Giant refactorings** and style-only changes that do not alter behaviour.
- **New runtime dependencies** without a strong reason. The CLI is installed on every user's machine.
- **Network calls beyond the three one-time downloads** listed under *Privacy* in the README.

### We love pull requests that

- **Fix or extend the docs.**
- **Fix bugs**, ideally with the steps that reproduce them.
- **Make Zotero Pair work for more people**: more platforms, Zotero versions, PDF layouts, languages.
- **Add or sharpen skills**, with the prompts you used to check them.

## Sending changes

**Build it, run it in Zotero, and try your change before opening a pull request.**

```bash
npm ci
npm run build:all
npm run typecheck && npm test
npm run install:addon      # your build into Zotero; restart Zotero afterwards
```

Touching the addon or its endpoints? Also run the end-to-end test, which drives a real Zotero (see the [development guide](https://yuanjua.github.io/zotero-pair/guide/development)). Touching the installers? Run `node scripts/e2e/install.mjs`.

When you open the pull request:

- **Follow the [pull request template](.github/pull_request_template.md)** and review your own diff first, AI-assisted code included.
- **For anything visible in Zotero, attach a screenshot or a short recording.**
- **Keep skills, docs and the CLI in step.** The tests fail when a skill or doc shows a command or flag that does not exist.
- Coding conventions are in [AGENTS.md](AGENTS.md); they apply to people too.

Opening a pull request does not guarantee a merge. A change that does not fit the project's direction may be declined, even after real work went into it, which is why a quick issue first is worth it.

## Reporting bugs

Use the [bug report form](https://github.com/yuanjua/zotero-pair/issues/new?template=10_bug_report.yml) and paste the output of `npx zotero-pair doctor`. It already contains your versions and which parts are installed.
