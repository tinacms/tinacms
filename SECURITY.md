# Security Policy

## Supported Versions

We only support the latest version of TinaCMS. If you are experiencing a security issue and are not on the latest version, please update to the latest version to see if the issue persists.

| Version | Supported          |
| :------ | :----------------- |
| Latest  | :white_check_mark: |
| < Latest | :x:                |

## Reporting a Vulnerability

We take the security of TinaCMS seriously. If you believe you have found a security vulnerability in the latest version of TinaCMS, please report it to us as described below.

**Do not report security vulnerabilities through public GitHub issues.**

### Before You Report

Read the [threat model](THREAT_MODEL.md). It says who TinaCMS trusts, where the security boundaries sit and which behaviours are intended. Its list of [commonly reported behaviours](THREAT_MODEL.md#commonly-reported-behaviours) can save you a report.

A behaviour that the threat model lists as intended is still open to challenge. If you can show an impact that the threat model does not consider, report it.

### How to Report

Use one of these private channels:

- Email us directly at **security@tina.io**.
- [Open a private vulnerability report on GitHub](https://github.com/tinacms/tinacms/security/advisories/new).

You can also find our security contact details in our [security.txt](https://tina.io/.well-known/security.txt).

### What to Include

To help us triage and resolve the issue quickly, please include:
- The specific package(s) affected (e.g., `tinacms`, `@tinacms/cli`, etc.)
- The version of the package where the vulnerability was found (must be the latest).
- A proof-of-concept or detailed steps to reproduce the issue.
- Any relevant configuration files (sanitized of secrets).

Tell us which security boundary the behaviour crosses. These five answers do that:

1. What access does the attacker already have?
2. What should that access allow?
3. What can the attacker do in practice?
4. What is the practical security impact?
5. What configuration or other conditions does the attack need?

We still investigate a credible report that cannot answer all five.

### How We Assess a Report

We answer three separate questions: is it a vulnerability, how severe is it, and when do we fix it. A low-severity vulnerability is still a vulnerability. The [threat model](THREAT_MODEL.md#assessing-security-findings) describes the rules that we apply.

| Finding | Our response |
| :------ | :----------- |
| A demonstrated vulnerability | We investigate and assess the severity. |
| A credible vulnerability without a working reproduction | We investigate in private. Some vulnerabilities are hard or unsafe to demonstrate, so we do not require a working exploit. |
| A concern without a credible attack scenario | We ask you for more detail. |
| A general suggestion to improve security | We consider it as security hardening. |

We do not close a report as "by design" only because the code behaves that way today. See [SEC-010](THREAT_MODEL.md#sec-010-by-design-needs-evidence).

### Scope

In scope:

- The packages in this repository.
- The official examples and starter projects, for the purpose that their documentation states.
- Insecure guidance in the official documentation.

A vulnerability in a third-party dependency is in scope when you can show that TinaCMS reaches the affected code. A scanner alert alone does not show that.

The threat model does not cover TinaCloud, the hosted service.

### AI-Assisted Research

We welcome research that uses AI tools. We judge a report on its technical merit, and the same evidence requirements apply. Verify a finding yourself before you send it. Do not send unverified output from automated tools in bulk.

### Response Timeline

- We will acknowledge receipt of your report.
- We aim to provide a preliminary assessment or triage quickly.
- We will notify you when a fix has been released.

Thank you for helping keep TinaCMS safe!

## Dependency Updates and Supply-Chain Policy

A freshly published package version is a supply-chain risk. Compromised or malicious releases are most often caught and yanked within the first couple of days, so we let new versions age before pulling them in.

Dependabot is configured with a 3-day cooldown in [`.github/dependabot.yml`](.github/dependabot.yml), so automated update PRs never propose a release younger than 3 days. A manual install bypasses that gate.

**Policy:** Do not run a manual install of `<pkg>@latest` (`pnpm add`, `npm install`, `yarn add`, or a hand-edited `package.json` bump) that pulls in a version published less than 3 days ago without a security sign-off.

- A security sign-off means explicit approval from a maintainer on the security team (security@tina.io).
- Check a version's publish date before installing: `npm view <pkg> time --json`.
- The rule covers forced transitive upgrades and resolution overrides, not just direct dependencies.
- An emergency upgrade (for example, a patch that itself fixes an active vulnerability) is the case for getting the sign-off, not for skipping it.
