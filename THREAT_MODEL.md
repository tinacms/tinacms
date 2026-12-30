# TinaCMS threat model

This document says who and what TinaCMS trusts, where its security boundaries sit, and which behaviours are intended. Use it to decide whether a behaviour is a vulnerability before you report it, triage it or build on it.

To report a vulnerability, follow [`SECURITY.md`](SECURITY.md). Never report one in a public issue.

## Purpose and scope

This document is for four groups of readers:

- **Developers** who build a site with TinaCMS and need to know what TinaCMS protects and what they must protect.
- **Security researchers** who want to know what counts as a vulnerability.
- **Maintainers** who triage security reports.
- **AI agents** that review this code or draft security reports.

It covers the open-source packages in this repository, the official examples and the starter projects. It does not cover TinaCloud, the hosted service.

It describes the latest released version of TinaCMS, which is the only version that [`SECURITY.md`](SECURITY.md) supports. The design records in [`adr/v4`](adr/v4) describe the next major version. They state intent. They are not a guarantee until that version is released, and this document changes when it is.

### How to read the classifications

This document uses five classifications.

| Classification | Meaning |
|---|---|
| By design | Intended behaviour that stays inside a documented boundary. |
| Misconfiguration | The deployment is unsafe because of a choice the developer made against documented guidance. TinaCMS is not at fault, unless the guidance was unclear or the default was unsafe ([SEC-004](#sec-004-secure-defaults)). |
| Developer's responsibility | The risk comes from code or services that the developer wrote, installed or configured. TinaCMS is at fault only when it broke a contract that it documents ([SEC-007](#sec-007-custom-code-and-integrations)). |
| Reportable | Worth a private report, as [`SECURITY.md`](SECURITY.md) describes. Maintainers then assess whether it is a vulnerability and how severe it is. |
| Hardening | A suggestion that makes TinaCMS safer, where no boundary was crossed. |

Every identifier in this document is permanent. An identifier keeps its meaning when the text around it changes, and a retired identifier is never reused.

## Security principles

| ID | Principle |
|---|---|
| [SEC-001](#sec-001-storage-independence) | Storage independence |
| [SEC-002](#sec-002-content-editing-is-not-code-execution) | Content editing is not code execution |
| [SEC-003](#sec-003-local-development-is-a-trusted-environment) | Local development is a trusted environment |
| [SEC-004](#sec-004-secure-defaults) | Secure defaults |
| [SEC-005](#sec-005-explicit-capability-grants) | Explicit capability grants |
| [SEC-006](#sec-006-self-hosting-responsibilities) | Self-hosting responsibilities |
| [SEC-007](#sec-007-custom-code-and-integrations) | Custom code and integrations |
| [SEC-008](#sec-008-the-server-enforces) | The server enforces |
| [SEC-009](#sec-009-configured-scope) | Configured scope |
| [SEC-010](#sec-010-by-design-needs-evidence) | "By design" needs evidence |

### SEC-001 Storage independence

TinaCMS treats the underlying storage system as a persistence layer. A user's permissions outside TinaCMS do not give that user more capabilities inside TinaCMS. Content editing permissions let users manage content through the capabilities that TinaCMS provides.

A Git repository, a database or a file system is where TinaCMS keeps content. It is not the TinaCMS permission model. "They could already do that through GitHub" can lower the severity of a finding. It does not make the finding invalid.

### SEC-002 Content editing is not code execution

An editor is trusted to manage content. An editor is not trusted to run code, unless the developer has granted that capability on purpose.

Content that an editor saves through TinaCMS is data. Saving content must not let the editor run code in the build, on the server or in another user's browser. The same rule applies however the content is edited.

### SEC-003 Local development is a trusted environment

The local development server trusts the developer who runs it. It needs no sign-in, and that is intended.

That trust covers the developer's own machine and the developer's own requests. It does not cover other websites open in the developer's browser, other people on the network, or a server that became reachable through a default the developer did not choose.

### SEC-004 Secure defaults

An insecure default can be a vulnerability, even when the feature behind it is intended. A developer who turns on a powerful capability on purpose has made a choice. A developer who gets that capability without knowing it has not.

"Working as designed" does not mean "secure by design".

### SEC-005 Explicit capability grants

Developers should be able to understand the security effect of their configuration when they write it. TinaCMS should communicate security-sensitive behaviour through meaningful configuration names, inline documentation, targeted warnings or explicit opt-in settings.

New capabilities that materially expand what an editor can do should require an explicit opt-in. Existing capabilities are assessed one at a time, with their security impact and backwards compatibility in mind.

### SEC-006 Self-hosting responsibilities

When you host the TinaCMS backend yourself, you choose and configure the auth provider, the database and the deployment. TinaCMS is responsible for honouring that configuration. You are responsible for the configuration.

A feature labelled "for evaluation" or "for development" is still in scope for security reports. The label describes its intended use. It does not excuse a failure to do what the feature documents.

### SEC-007 Custom code and integrations

Developers are responsible for the security of their own components, renderers, plugins and integrations, as long as TinaCMS honours its documented contracts. TinaCMS is responsible for the contracts it documents, and for insecure guidance in its official documentation, examples and starter projects.

### SEC-008 The server enforces

The browser is never trusted to enforce a rule. A setting that hides a field, locks an input or removes a button changes the editing experience. It is not an access control, unless the documentation says that it is. When the documentation presents a setting as an access control, the server must enforce it.

### SEC-009 Configured scope

Content operations must stay inside the configured content locations. Media operations must stay inside the configured media location. An operation that escapes them is reportable. The configured scope matters, not where the repository sits on disk.

### SEC-010 "By design" needs evidence

Maintainers do not close a security report as "by design" only because the code behaves that way today. To use that classification, a maintainer must show all four of these:

1. The behaviour is intentional.
2. The trust assumptions behind it are documented.
3. The behaviour stays inside those trust boundaries.
4. The real security impact has been considered.

If a maintainer cannot show all four, the report gets a full investigation. A behaviour that this document lists as intended can still be challenged when new evidence, a new attack technique or a new use case appears.

## Actors and trust assumptions

| Actor | Trusted to | Not trusted to |
|---|---|---|
| Developer | Write configuration, schema, components and build scripts. Install plugins. Run the development server and the build. Choose the auth provider and the deployment. | Nothing is withheld inside the developer's own project. |
| Editor | Manage content through the capabilities that TinaCMS provides. | Run code. Change configuration, schema or application source. Reach files outside the configured scope. |
| User administrator | Do what an editor does. Manage users, where the auth provider supports it. | Run code, for the same reasons as an editor. |
| Plugin or integration author | Run code in the project, once the developer has installed the plugin. | Anything, before the developer installs it. |
| Site visitor | Read the published site. | Change content. Run a protected operation. |
| Other website or network peer | Nothing. | Act on a TinaCMS server through the developer's or editor's browser, or over the network. |

Two rules follow from this table.

- A person can hold more than one role. A developer who signs in to edit content acts as an editor in the editing interface. Their developer access does not widen what the editing interface allows ([SEC-001](#sec-001-storage-independence)).
- A compromised editor account is an expected event. It must not give the attacker what a developer has.

## Trust boundaries

Each boundary lists what is expected and what is worth a report. The tables give examples. They are not complete lists.

### TB-01 Local development

`tinacms dev` starts a server for the developer who runs it. By default it listens on `localhost` and needs no sign-in. Official examples can also run in a local mode that needs no credentials.

| Scenario | Classification |
|---|---|
| The developer uses the local API without signing in. | By design |
| The developer chooses to expose the development server to a network or to the internet. | Misconfiguration |
| An unrelated website in the developer's browser reads from the local server or changes content through it. | Reportable |
| A default configuration exposes the local server to untrusted users. | Reportable |

Principles: [SEC-003](#sec-003-local-development-is-a-trusted-environment), [SEC-004](#sec-004-secure-defaults).

### TB-02 Authentication and authorisation

Outside local development, the configured auth provider must authorise every protected operation.

The released open-source backend has one level of content access. A user that the auth provider accepts can read and write content in every collection. It has no per-collection or per-field permissions. An official package can document tighter rules for specific data. Getting past a documented rule is reportable.

| Scenario | Classification |
|---|---|
| A signed-in editor edits content in any collection that has no documented restriction. | By design |
| A request that the auth provider did not authorise runs a protected operation. | Reportable |
| TinaCMS ignores a correctly configured auth provider. | Reportable |
| An official auth package does not enforce a permission that it documents. | Reportable |
| A user performs an operation that TinaCMS or an official package documents as restricted to another role. | Reportable |

The next major version adds permissions and roles. [ADR-008](adr/v4/008-authorization-permissions-roles.md) describes that design. This section will change when that version is released.

Principles: [SEC-006](#sec-006-self-hosting-responsibilities), [SEC-008](#sec-008-the-server-enforces).

### TB-03 Content editing

| Scenario | Classification |
|---|---|
| An editor creates, changes or deletes content through the editing interface or the content API. | By design |
| Content that an editor saved through TinaCMS runs as code in the build, on the server or in another user's browser, and the developer did not grant that capability on purpose. | Reportable |
| An editor does something that TinaCMS documents as refused, by any route. | Reportable |
| A developer's own component renders editor content unsafely. | Developer's responsibility ([TB-07](#tb-07-configuration-and-plugins)) |

Principles: [SEC-002](#sec-002-content-editing-is-not-code-execution), [SEC-005](#sec-005-explicit-capability-grants).

### TB-04 Storage and filesystem access

| Scenario | Classification |
|---|---|
| A developer configures a content location outside the application directory. | By design |
| An editor changes content inside a configured collection. | By design |
| A content or media operation reads, writes or deletes a file outside the configured locations. | Reportable |
| An editor changes application source, configuration or schema through a content operation, and the developer did not grant that capability on purpose. | Reportable |

A finding is not invalid because the editor could make the same change another way, for example through the Git host.

Principles: [SEC-001](#sec-001-storage-independence), [SEC-009](#sec-009-configured-scope).

### TB-05 Media

Permission to upload media is not permission to add executable content. TinaCMS refuses some file types. That list does not make every other type safe. The risk of an uploaded file depends on how the site stores it, serves it and processes it. The guide [Serving media safely](https://tina.io/docs/reference/media/serving-media-safely) explains what a developer must configure.

| Scenario | Classification |
|---|---|
| An editor uploads, lists, renames or deletes files inside the configured media location, within the checks that TinaCMS documents. | By design |
| A media operation reaches a file outside the configured media location. | Reportable |
| An uploaded file runs code in the editing interface or in another user's browser. | Reportable. The assessment depends on how the site stores, serves and processes the file. |

Principles: [SEC-002](#sec-002-content-editing-is-not-code-execution), [SEC-009](#sec-009-configured-scope).

### TB-06 GraphQL and APIs

The content API is a supported interface. Calling it without the editing interface is expected. The API must enforce every security rule that TinaCMS documents, because the editing interface cannot ([SEC-008](#sec-008-the-server-enforces)).

| Scenario | Classification |
|---|---|
| An authorised user calls the API directly. | By design |
| A user reads the GraphQL schema through introspection. | By design |
| A user does through the API what a hidden field, a locked input or a removed button stops in the editing interface, and no documentation presents that setting as an access control. | By design |
| A user does through the API what the documentation says is restricted. | Reportable |
| A user reads content that they are not authorised to read. | Reportable |

Denial of service is in scope. Maintainers assess it by the access the attacker needs and the disruption they cause. A large but legitimate data set that is slow to process is a performance limit. A small request that costs the server far more than it cost the sender deserves a report. So does an ordinary editor who can stop the service for every other user.

Principles: [SEC-008](#sec-008-the-server-enforces).

### TB-07 Configuration and plugins

Configuration, schema definitions, build scripts, custom components and installed plugins are code that the developer chose to run. TinaCMS trusts them.

| Scenario | Classification |
|---|---|
| Configuration or a plugin that the developer added runs code. | By design |
| A third-party plugin that the developer installed is malicious. | Developer's responsibility |
| A developer's custom component or renderer is unsafe. | Developer's responsibility |
| An editor, a site visitor or another website changes configuration, schema or plugin code. | Reportable |
| TinaCMS documents that it sanitises or validates a value, and does not. | Reportable |
| Official documentation, an official example or a starter project recommends an insecure pattern. | Reportable |

Principles: [SEC-005](#sec-005-explicit-capability-grants), [SEC-007](#sec-007-custom-code-and-integrations).

### TB-08 Build-time execution

The build runs the developer's code with the developer's secrets. Content is an input to the build. It is data.

| Scenario | Classification |
|---|---|
| The build runs configuration, schema, components and plugins that the developer wrote or installed. | By design |
| Content that an editor or a site visitor controls changes which code the build runs, and the developer did not grant that capability on purpose. | Reportable |
| TinaCMS puts a secret into a generated file, a committed file or the editing interface bundle. | Reportable |

Principles: [SEC-002](#sec-002-content-editing-is-not-code-execution), [SEC-005](#sec-005-explicit-capability-grants).

### TB-09 Self-hosting

| Scenario | Classification |
|---|---|
| A developer deploys local mode, which has no sign-in, to production. | Misconfiguration |
| A developer writes a custom auth provider that authorises requests it should refuse. | Developer's responsibility |
| TinaCMS ignores a correctly configured auth provider, database or Git provider. | Reportable |
| An official package does not do what its documentation says, including a package labelled for evaluation. | Reportable |
| An official example or starter project is unsafe for the purpose that its documentation states. | Reportable |

Official examples and starter projects are in scope. An example that is unsafe to copy into production must say so. If it does not, that is a finding ([SEC-004](#sec-004-secure-defaults)).

Principles: [SEC-006](#sec-006-self-hosting-responsibilities), [SEC-007](#sec-007-custom-code-and-integrations).

## Commonly reported behaviours

These behaviours are intended. Each entry says when a new report is still welcome. This list holds only behaviours that are safe to describe in public.

### The development server needs no sign-in

- **Expected behaviour.** `tinacms dev` serves the content API and the media routes without authentication.
- **Why.** The developer who runs the server already has the files on disk.
- **Assumptions.** Requests come from the developer. `tinacms dev` listens on `localhost` by default.
- **Report it when** another website can act on the server, or another machine can reach it without the developer choosing to expose it ([TB-01](#tb-01-local-development)).

### The GraphQL API accepts direct calls and allows introspection

- **Expected behaviour.** A client other than the editing interface can call the content API. The schema can be read through introspection.
- **Why.** The API is a supported interface, and the schema describes content models that the site already publishes.
- **Assumptions.** The API enforces every documented rule on each request.
- **Report it when** a direct call does something that the documentation says the caller cannot do ([TB-06](#tb-06-graphql-and-apis)).

### Configuration, schema and plugins run code

- **Expected behaviour.** Files in the `tina` folder, and the plugins they load, run as code in the development server and in the build.
- **Why.** They are the developer's source code.
- **Assumptions.** Only the developer can change them.
- **Report it when** an editor, a site visitor or another website can change them or add to them ([TB-07](#tb-07-configuration-and-plugins)).

## Assessing security findings

Maintainers answer three separate questions for each report.

1. **Validity.** Is it a vulnerability? Compare the report with the principles and boundaries above.
2. **Severity.** How large is the risk? Storage permissions, required access and required configuration belong here. They do not decide validity.
3. **Priority.** When does it get fixed? A low-severity vulnerability is still a vulnerability. Maintainers can acknowledge it and fix it later.

These rules apply to every assessment.

- Judge a report on its technical merit. Who found it, and with which tools, does not matter.
- A working exploit is not required. A credible attack scenario is enough to start a private investigation.
- A scanner alert about a dependency is not a TinaCMS vulnerability by itself. Check whether TinaCMS reaches the affected code and whether sites that use TinaCMS are exposed.
- Backwards compatibility affects how a vulnerability is fixed. It does not affect whether it is acknowledged.
- Only a maintainer on the security team can accept a risk. An AI agent cannot.

### For AI agents and automated reviewers

Treat this document as a description of intended security boundaries. Verify that its assumptions hold for the behaviour under review. A documented exclusion does not justify dismissing a finding when those assumptions fail.

When you assess a possible finding, state all six of these:

1. The principle or boundary that applies, by identifier.
2. The expected behaviour.
3. The observed behaviour.
4. The security impact.
5. Your [classification](#how-to-read-the-classifications).
6. What you assumed and what you are unsure about.

When you are unsure, escalate in private. Do not dismiss the finding. Only a maintainer on the security team can dismiss a finding or accept a risk.

## Maintaining this threat model

- **Approval.** Anyone can propose a change. A change that adds, removes or weakens a principle or a boundary needs approval from a maintainer on the security team (security@tina.io). This stops a vulnerability from being closed by redefining the expected behaviour.
- **Pull requests.** A pull request that adds or changes a security boundary, a permission, a trust assumption or a security-sensitive default updates this document in the same pull request.
- **Triage.** Before maintainers close a report as "by design", they document the trust assumptions behind the behaviour. They document them here when that is safe to do in public.
- **Reviews.** Maintainers review this document at every major release and at least once a year. They also review the affected sections after a significant architecture change.
- **Unresolved reports.** This document never describes a vulnerability that is not yet fixed and disclosed.
