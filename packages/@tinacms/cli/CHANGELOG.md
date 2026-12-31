# tinacms-cli

## 4.0.8

### Patch Changes

- [#8281](https://github.com/tinacms/tinacms/pull/8281) [`9accf67`](https://github.com/tinacms/tinacms/commit/9accf671b566bacb960480c422d384239235ddbf) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - Support Node 26. On Node 26, `npm install @tinacms/cli` and `npm install create-tina-app` now pick the latest version. If you already installed `@tinacms/cli` 3.0.0, run `npm install @tinacms/cli@latest`, because a `^3.0.0` range never moves to 4.x.

- Updated dependencies [[`feb1a27`](https://github.com/tinacms/tinacms/commit/feb1a2794667ac41b71a4beafb795d99b94b6dce), [`7f1ac72`](https://github.com/tinacms/tinacms/commit/7f1ac723c6e2c6c46187a45dde6cbeae1fc66e8b)]:
  - tinacms@3.15.5
  - @tinacms/graphql@4.2.1

## 4.0.7

### Patch Changes

- [#8170](https://github.com/tinacms/tinacms/pull/8170) [`922845a`](https://github.com/tinacms/tinacms/commit/922845aeaea4d2318ee893736107816863f22ff5) Thanks [@kulesy](https://github.com/kulesy)! - Bump `isomorphic-git` to ^1.38.8 in `@tinacms/graphql` and `minimatch` to ^11.0.10 in `@tinacms/cli`.

- [#8127](https://github.com/tinacms/tinacms/pull/8127) [`e48d925`](https://github.com/tinacms/tinacms/commit/e48d9256c496c316600428666fa78d38f1f74820) Thanks [@Tyagiquamar](https://github.com/Tyagiquamar)! - Fix `tinacms build` generating `tina/__generated__/types.ts` with duplicate `*Filter` input and enum declarations. `@graphql-codegen/typescript-operations` v6 re-emits every input and enum its operations use, which collided with the declarations written by the `typescript` plugin in the same module and broke non-`tsc` consumers such as Babel-based docgen with `SyntaxError: Identifier '...' has already been declared`.

- [#8179](https://github.com/tinacms/tinacms/pull/8179) [`d3bba5a`](https://github.com/tinacms/tinacms/commit/d3bba5a8e11bcc6fd85c58c0fb54fe17464387e9) Thanks [@KahaMason](https://github.com/KahaMason)! - Bump `vite` to ^7.3.8 in `@tinacms/cli` and ^6.4.6 in `@tinacms/scripts`.

- Updated dependencies [[`922845a`](https://github.com/tinacms/tinacms/commit/922845aeaea4d2318ee893736107816863f22ff5), [`e188f34`](https://github.com/tinacms/tinacms/commit/e188f346563b87ff2ba3ebafbe95e16a7737d31b), [`bd74b86`](https://github.com/tinacms/tinacms/commit/bd74b863d83dfa624aef6cea626e1a29de6ac725), [`5bace2f`](https://github.com/tinacms/tinacms/commit/5bace2fa7fe74cb9c1bb79006c2246247a8baed5), [`68326c7`](https://github.com/tinacms/tinacms/commit/68326c71348a94795dc2090db0df0df06fc843b4)]:
  - @tinacms/graphql@4.1.2
  - tinacms@3.15.4
  - @tinacms/metrics@2.1.4
  - @tinacms/schema-tools@2.11.0
  - @tinacms/search@1.2.26

## 4.0.6

### Patch Changes

- [#8098](https://github.com/tinacms/tinacms/pull/8098) [`a2a31ae`](https://github.com/tinacms/tinacms/commit/a2a31aed64186f620084b330064abd9d6f817199) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - Fix `tinacms dev` and codegen failing when the project path contains a space

- [#8008](https://github.com/tinacms/tinacms/pull/8008) [`6a63b4e`](https://github.com/tinacms/tinacms/commit/6a63b4e0c2256adca1a3fbc09e6d6c88bfc6c666) Thanks [@dependabot](https://github.com/apps/dependabot)! - Bump minimatch from 5.1.6 to 5.1.9

- [#8022](https://github.com/tinacms/tinacms/pull/8022) [`995d1dc`](https://github.com/tinacms/tinacms/commit/995d1dc9b5917ea763aa865f62d0e53e8ed4e5c7) Thanks [@officialasishkumar](https://github.com/officialasishkumar)! - Wait for the datalayer server to be listening before `tinacms dev`, `build` and `audit` connect to it, and stop the command with an error naming the cause when the server can't start. Previously a listen failure other than a busy port was swallowed, leaving the command stuck on "Indexing local files".

- Updated dependencies [[`0463576`](https://github.com/tinacms/tinacms/commit/04635762a184ae3ae5242828145d24f19c873a45), [`5e42004`](https://github.com/tinacms/tinacms/commit/5e4200469dded87c2fd561e31450df9008e9ac98), [`f4e222a`](https://github.com/tinacms/tinacms/commit/f4e222ad0ef301ac83342e5096d7f53e701a3472), [`f214222`](https://github.com/tinacms/tinacms/commit/f2142226dad67327afb991af8ee8c9e3cccb1817), [`f5a5746`](https://github.com/tinacms/tinacms/commit/f5a5746094071ed46d6865fba9a92d05fc92b697), [`d58251f`](https://github.com/tinacms/tinacms/commit/d58251fe0e641ecc28c7a444a0f934c3a1de4344), [`015b7a1`](https://github.com/tinacms/tinacms/commit/015b7a14f5589aed868aac342851ee6975615891)]:
  - tinacms@3.15.3
  - @tinacms/graphql@4.1.1

## 4.0.5

### Patch Changes

- [#8019](https://github.com/tinacms/tinacms/pull/8019) [`a547b2f`](https://github.com/tinacms/tinacms/commit/a547b2f77b2b4807a4d4fb5feb1a9ecb73c046d1) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - Cap Rollup's `maxParallelFileOps` at 100 in the production admin build, so `tinacms build` no longer fails with `EMFILE: too many open files` on hosts with a 1024 open-file limit, such as Cloudflare Workers Builds.

- [#7966](https://github.com/tinacms/tinacms/pull/7966) [`96196d6`](https://github.com/tinacms/tinacms/commit/96196d6056bb61571088a3ca63680b4c2e2d12e8) Thanks [@Spence1115](https://github.com/Spence1115)! - Move `@graphql-tools/load` to 8.1.21 and `@graphql-tools/graphql-file-loader` to 8.1.24, so the CLI no longer pulls in `@graphql-tools/utils` 9.2.1, which is affected by GHSA-7mx3-vvmw-hjmv (prototype pollution in `mergeDeep`).

- Updated dependencies [[`c91c528`](https://github.com/tinacms/tinacms/commit/c91c528f51171ee8a5955831738c2ece5ef8bed2)]:
  - tinacms@3.15.2

## 4.0.4

### Patch Changes

- [#7145](https://github.com/tinacms/tinacms/pull/7145) [`46f5bab`](https://github.com/tinacms/tinacms/commit/46f5babc3bcb23a0390247dfd8b715661e8c814a) Thanks [@kulesy](https://github.com/kulesy)! - `tinacms build --partial-reindex` now clears every index entry for deleted documents, including entries left over from an earlier value. Self-hosted sites that build this way no longer hit "Error querying file" on a collection sorted by a field that changed before the document was deleted.

- Updated dependencies [[`46f5bab`](https://github.com/tinacms/tinacms/commit/46f5babc3bcb23a0390247dfd8b715661e8c814a), [`2811d2c`](https://github.com/tinacms/tinacms/commit/2811d2c4d353a5ff45a12862b3cd4170d7119fd3)]:
  - @tinacms/graphql@4.1.0

## 4.0.3

### Patch Changes

- [#7782](https://github.com/tinacms/tinacms/pull/7782) [`dc74885`](https://github.com/tinacms/tinacms/commit/dc7488576604c019bb3284401a7088777dcfbe90) Thanks [@kulesy](https://github.com/kulesy)! - Bump `js-yaml` to `^4.3.2` in `@tinacms/cli` and `^3.15.2` in `@tinacms/graphql`, which fixes a high-severity advisory in each.

- [#7741](https://github.com/tinacms/tinacms/pull/7741) [`c89dfca`](https://github.com/tinacms/tinacms/commit/c89dfca256247c0fb3512fedcc4132c32cc96684) Thanks [@haigou-web](https://github.com/haigou-web)! - Return plain objects from the self-hosted database client

  `graphql-js` builds its result objects with a `null` prototype. React Server
  Components reject those when they cross the server/client boundary ("Only plain
  objects can be passed to Client Components"), so self-hosted queries failed in
  the Next.js App Router. The generated `databaseRequest()` now normalises the
  result before returning it.

- Updated dependencies [[`53ae895`](https://github.com/tinacms/tinacms/commit/53ae8954de8668e5eeb92d817bfbf12bf39cb17d), [`dc74885`](https://github.com/tinacms/tinacms/commit/dc7488576604c019bb3284401a7088777dcfbe90), [`787c7a9`](https://github.com/tinacms/tinacms/commit/787c7a9daf7740dbfb148d25a74367948bcbaade), [`e627dc9`](https://github.com/tinacms/tinacms/commit/e627dc9c20b59d851b59a36c015f8232359448c0), [`034e88f`](https://github.com/tinacms/tinacms/commit/034e88ff9fb8035b1443397b5d981313a44fa30f), [`d828a9e`](https://github.com/tinacms/tinacms/commit/d828a9efdd40c0c554df5adc4d635e5818f96598), [`5750d3b`](https://github.com/tinacms/tinacms/commit/5750d3bc84c18d4fb6332aa5a499d33fca973b0f), [`abb7c15`](https://github.com/tinacms/tinacms/commit/abb7c153b2db6cd9bf42da6ddfaa5d2b08029861)]:
  - tinacms@3.15.0
  - @tinacms/graphql@4.0.1
  - @tinacms/app@2.6.0
  - @tinacms/schema-tools@2.11.0

## 4.0.2

### Patch Changes

- [#7051](https://github.com/tinacms/tinacms/pull/7051) [`5b3bcfb`](https://github.com/tinacms/tinacms/commit/5b3bcfb7bcdbbf7868e89bd2ffbfc6ec57ca6e4e) Thanks [@kulesy](https://github.com/kulesy)! - `tinacms build` now regenerates `tina/tina-lock.json`, which TinaCloud reads to index your schema. Before this, only `tinacms dev` wrote it, so a project that changed its schema and only ran `tinacms build` locally committed a stale lock file. A build in CI still doesn't commit the file, so after a schema change run `tinacms build` or `tinacms dev` locally and push `tina/tina-lock.json`.

- [#7786](https://github.com/tinacms/tinacms/pull/7786) [`34e54fa`](https://github.com/tinacms/tinacms/commit/34e54faecddca4ea057b74f44e43b91a195f0d59) Thanks [@kulesy](https://github.com/kulesy)! - When `tinacms build` stops on a failed TinaCloud index, print the reason TinaCloud gives, such as the YAML error behind "Unable to seed", instead of only the file name or the word "undefined".

- [#7722](https://github.com/tinacms/tinacms/pull/7722) [`f3cf692`](https://github.com/tinacms/tinacms/commit/f3cf6922cfa178e0e301547df88d6565d8a305a8) Thanks [@wicksipedia](https://github.com/wicksipedia)! - The self-hosted init template now shows the `authCollection.admins` option. `tinacms init` now notes that the built-in self-hosted login is not production grade and points to dedicated auth providers.

- Updated dependencies [[`7998180`](https://github.com/tinacms/tinacms/commit/799818046dcea70ea6367199cea025d7ff4b0e3d), [`15818bc`](https://github.com/tinacms/tinacms/commit/15818bce7a4b83072d2b0d4a9e96025b6ac8f14a), [`f3cf692`](https://github.com/tinacms/tinacms/commit/f3cf6922cfa178e0e301547df88d6565d8a305a8), [`12cdee6`](https://github.com/tinacms/tinacms/commit/12cdee614c5273d1f772ee8dc18ce37b91a2197c), [`4f2758e`](https://github.com/tinacms/tinacms/commit/4f2758e3067ca2a2db40593a0e4a1040b51ad127)]:
  - tinacms@3.14.4
  - @tinacms/graphql@4.0.0
  - @tinacms/app@2.5.15
  - @tinacms/search@1.2.26

## 4.0.1

### Patch Changes

- [`5db1597`](https://github.com/tinacms/tinacms/commit/5db1597953eb4dd24c23c7b5e441702b749d46ac) Thanks [@Aibono1225](https://github.com/Aibono1225)! - Validate media upload file types on the server and reject active document types (e.g. `.html`, `.js`, `.xml`) instead of relying on the client-side accept filter alone.

- Updated dependencies [[`d281cdf`](https://github.com/tinacms/tinacms/commit/d281cdf3a1dc1d5ef42d2bfd15c29224acc9d201)]:
  - tinacms@3.14.3

## 4.0.0

### Major Changes

- [#7409](https://github.com/tinacms/tinacms/pull/7409) [`e6bf2cf`](https://github.com/tinacms/tinacms/commit/e6bf2cf958e9acffffff73bfe90e492d3491bf05) Thanks [@wicksipedia](https://github.com/wicksipedia)! - `tinacms init` no longer migrates a Forestry site.

  The command used to look for `.forestry/settings.yml`, offer to convert the Forestry templates into Tina collections, and write a `tina/templates.ts` file next to the config. That path is gone, and so is the `--forestryPath` option. Running `tinacms init` in a project that still has a `.forestry` directory now sets up TinaCMS the same way it does for any other existing site, with one `post` collection to start from.

  If you still need to move a Forestry site, run the migration with `@tinacms/cli` 3.x first, then upgrade. Forestry.io was sunset in 2023, and the conversion has not changed since.

  `tinacms init` also no longer runs prettier over the generated `tina/config.ts` and Next.js API route. The files now use single quotes, semicolons and a two-space indent, and their imports are merged per module and sorted. Run your own formatter over them if your project uses a different style. `prettier` is no longer a dependency of `@tinacms/cli`.

### Patch Changes

- Updated dependencies [[`dff369c`](https://github.com/tinacms/tinacms/commit/dff369c296f84347ad816ab9f737e74fc8268073), [`e6bf2cf`](https://github.com/tinacms/tinacms/commit/e6bf2cf958e9acffffff73bfe90e492d3491bf05), [`36040e7`](https://github.com/tinacms/tinacms/commit/36040e7a94039d3138ba665600b584f6e82b5a80), [`82a7c3b`](https://github.com/tinacms/tinacms/commit/82a7c3be6e493f403050791ed25715a59d824339), [`5b78903`](https://github.com/tinacms/tinacms/commit/5b78903558530ae2837c8ebafed615dd586b6259)]:
  - @tinacms/schema-tools@2.10.1
  - @tinacms/metrics@2.1.4
  - tinacms@3.14.2
  - @tinacms/graphql@3.0.0

## 3.1.0

### Minor Changes

- [#7556](https://github.com/tinacms/tinacms/pull/7556) [`4a578f9`](https://github.com/tinacms/tinacms/commit/4a578f972431034ca682ae3446a8e74c4f60b7c4) Thanks [@wicksipedia](https://github.com/wicksipedia)! - Bump `vite` from `^6.4.3` to `^7.3.6`.

  Vite 6 needs esbuild 0.25, and `@tinacms/cli` uses esbuild 0.28 directly, so installs had two esbuild binaries. Vite 7 accepts esbuild 0.28, so the CLI and Vite share one binary.

  The `tinacms` binary refuses to start on Node.js older than 22. This matches the Node.js LTS lines that TinaCMS supports, 22 and 24. Vite 7 does not run on Node.js 18. On an older Node.js version, the binary exits with code 1, so a CI build stops instead of skipping `tinacms build`.

  The admin build uses the Vite 7 default browser targets: Chrome 107, Edge 107, Firefox 104, and Safari 16. The Vite 6 targets were Chrome 87, Edge 88, Firefox 78, and Safari 14.

### Patch Changes

- [#7517](https://github.com/tinacms/tinacms/pull/7517) [`1cb57e3`](https://github.com/tinacms/tinacms/commit/1cb57e37259e360bf7b0f489059b104dcc2b0666) Thanks [@wicksipedia](https://github.com/wicksipedia)! - `tinacms build` and `tinacms dev` print the same boxed summary in CI as they do locally. Before this change, any environment that set `CI` (GitHub Actions, most other CI providers) got the summary as a raw JSON object instead.

- Updated dependencies [[`ff3088e`](https://github.com/tinacms/tinacms/commit/ff3088e9aae28dea93bd8b9c8cad8f8a33d3a78d), [`288244e`](https://github.com/tinacms/tinacms/commit/288244efb544f4ad0712002c8609a5dc6f1d83db), [`b5ad014`](https://github.com/tinacms/tinacms/commit/b5ad014f1ec6c3009b8396315608f1a82efd31c1)]:
  - tinacms@3.14.1

## 3.0.0

### Major Changes

- [#7229](https://github.com/tinacms/tinacms/pull/7229) [`2a70b77`](https://github.com/tinacms/tinacms/commit/2a70b77f023f9c6f042de4ae4dcada565c7b9be8) Thanks [@wicksipedia](https://github.com/wicksipedia)! - Rich-text fields use a new `RichText` GraphQL scalar, and the generated TypeScript types map it to `TinaMarkdownContent` instead of `any`.

  Rich-text fields used the generic `JSON` scalar, which `_values`, `templates` and `fields` also use. A scalar maps to one TypeScript type, and `any` was the only type that fit both a rich-text document and arbitrary JSON. So `data.post._body` came out as `any`, and TypeScript did not check code that read it.

  ```
  RichText -> TinaMarkdownContent   (new)
  JSON     -> any                   (unchanged, so `_values` still indexes freely)
  ```

  GraphQL query documents do not change, and the server needs no resolver for the new scalar. `buildASTSchema` passes custom scalars through, so the server indexes and resolves rich text as before. In `schema.gql`, rich-text fields change from `JSON` to `RichText`.

  This breaks TypeScript code that relied on `any`. TypeScript now reports reads of properties that `TinaMarkdownContent` does not declare, such as `.text` on a text node or `.slice` on the body. To read node properties such as `text`, add them to your own node type.

  Update `tinacms` at the same time. `<TinaMarkdown>` in the latest `tinacms` accepts a `null` or `undefined` `content`, so you can pass an optional rich-text field to it without a guard.

### Patch Changes

- [#7526](https://github.com/tinacms/tinacms/pull/7526) [`d030d41`](https://github.com/tinacms/tinacms/commit/d030d414d39e15de79bf36e4c728d57205e71dde) Thanks [@wicksipedia](https://github.com/wicksipedia)! - Values written into the generated client are now emitted as JS literals rather than being interpolated between quotes. A branch name that contains a quote, a backslash or a newline is kept as part of the URL string instead of changing the surrounding code. The same applies to the token, the cache directory and the error policy.

- Updated dependencies [[`901975f`](https://github.com/tinacms/tinacms/commit/901975f9974d92be3d881998741602ae0d99f05e), [`2bbbaaf`](https://github.com/tinacms/tinacms/commit/2bbbaaf809453b4046b09692cec45ec5e4cc2c04), [`c5407b7`](https://github.com/tinacms/tinacms/commit/c5407b7f97c922ddace0062a3c8b04d34b921a91), [`96d6efe`](https://github.com/tinacms/tinacms/commit/96d6efe03e7fc9515d2caa7fe81f54f41abcd2e6), [`a658075`](https://github.com/tinacms/tinacms/commit/a658075e87aa973a81620a6ff89ff48c11003a0f), [`60db64b`](https://github.com/tinacms/tinacms/commit/60db64bf3e80550fcaf6f9c4ec79c19191c1702c), [`2a70b77`](https://github.com/tinacms/tinacms/commit/2a70b77f023f9c6f042de4ae4dcada565c7b9be8), [`b57dbf4`](https://github.com/tinacms/tinacms/commit/b57dbf4b56201aef15cd92caa49fd12ab96bbecf), [`2a70b77`](https://github.com/tinacms/tinacms/commit/2a70b77f023f9c6f042de4ae4dcada565c7b9be8)]:
  - tinacms@3.14.0
  - @tinacms/graphql@3.0.0
  - @tinacms/app@2.5.14
  - @tinacms/search@1.2.25

## 2.7.0

### Minor Changes

- [#7477](https://github.com/tinacms/tinacms/pull/7477) [`fd6aaaf`](https://github.com/tinacms/tinacms/commit/fd6aaaf5b85a907c0803bbd20dd1d4f972677589) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - Make the image field's `accept` work on `list: true` fields, and filter by extension server-side everywhere. The list variant built each item input from a bare `{component: 'image'}`, so a gallery got no dropzone restriction and no insert guard. The local dev server now accepts an `ext` param on `/media/list`, filtering before it paginates, so the media manager's type filter no longer narrows a page after the fact. A `staticMedia` store reports no extension filtering and hides the control rather than showing one that would leave a near-empty grid.

### Patch Changes

- [#7476](https://github.com/tinacms/tinacms/pull/7476) [`f48009e`](https://github.com/tinacms/tinacms/commit/f48009ec6cabe28427a430b80299fe92ede5da0d) Thanks [@kulesy](https://github.com/kulesy)! - chore(tinacms-pkgs): point `repository.directory` at each package's own folder

  Eight packages declared a `repository.directory` copied from whichever package they were forked from, so the "repository" link on their npm pages resolved to unrelated source. Also drops a dead `generate:schema` script from `@tinacms/metrics`, `@tinacms/cli` and `@tinacms/schema-tools` - it referenced a `scripts/generateSchema.js` that has never existed in the repo and nothing invoked it.

- [#7491](https://github.com/tinacms/tinacms/pull/7491) [`9fa7a4f`](https://github.com/tinacms/tinacms/commit/9fa7a4f5d03e2d53ca2ab0604db5b7b9521ec4ca) Thanks [@kulesy](https://github.com/kulesy)! - Surface the real error from TinaCloud when the `tinacms build` schema checks fail. Previously both remote checks read the response body without looking at the HTTP status or an `errors` array, so any server-side error was reported as "The remote GraphQL schema does not exist. Check indexing for this branch." (or its Tina schema equivalent), pointing users at indexing when indexing was fine. Both checks now throw with the server's own error message, include the HTTP status code for non-2xx responses, report an unparseable response body instead of failing with a JSON syntax error, and keep the "does not exist" message only for a successful response that genuinely contains no schema. When the server reports that `DocumentFilter` or `DocumentMutation` has no fields, the error also points at a stale `tina/tina-lock.json`, since that means the indexed schema has no collections.

- Updated dependencies [[`d340dab`](https://github.com/tinacms/tinacms/commit/d340dab38c0356a9aa86f1531e317924b25c68fa), [`57707bf`](https://github.com/tinacms/tinacms/commit/57707bff31b1f7512119fe3e58009126ab0f1172), [`f48009e`](https://github.com/tinacms/tinacms/commit/f48009ec6cabe28427a430b80299fe92ede5da0d), [`2264a16`](https://github.com/tinacms/tinacms/commit/2264a164bd09682ee8cca69e8af5ba324ce20b22), [`fd6aaaf`](https://github.com/tinacms/tinacms/commit/fd6aaaf5b85a907c0803bbd20dd1d4f972677589), [`fd6aaaf`](https://github.com/tinacms/tinacms/commit/fd6aaaf5b85a907c0803bbd20dd1d4f972677589), [`7c21906`](https://github.com/tinacms/tinacms/commit/7c2190666b8717eee88c68531c5fd9efdd6ced0e), [`9a7092d`](https://github.com/tinacms/tinacms/commit/9a7092db53193e0d9942a061b35860fbc00e83a1), [`d340dab`](https://github.com/tinacms/tinacms/commit/d340dab38c0356a9aa86f1531e317924b25c68fa), [`aa686c6`](https://github.com/tinacms/tinacms/commit/aa686c64932fca9775fb4a4c06840a2480e6f560), [`37f2e6a`](https://github.com/tinacms/tinacms/commit/37f2e6ac4d7e33faed049d5bc224fcb030095ef1), [`d340dab`](https://github.com/tinacms/tinacms/commit/d340dab38c0356a9aa86f1531e317924b25c68fa)]:
  - @tinacms/schema-tools@2.10.0
  - tinacms@3.13.0
  - @tinacms/metrics@2.1.3
  - @tinacms/graphql@2.4.11
  - @tinacms/app@2.5.13

## 2.6.1

### Patch Changes

- [#7454](https://github.com/tinacms/tinacms/pull/7454) [`41263f5`](https://github.com/tinacms/tinacms/commit/41263f503e4c02f3b9272aa5dca6fc2c572a60eb) Thanks [@kulesy](https://github.com/kulesy)! - Bump `js-yaml` to 4.3.1, picking up an upstream security fix (GHSA-5p4m-2wfm-xmqj)

- [#7468](https://github.com/tinacms/tinacms/pull/7468) [`00a8b82`](https://github.com/tinacms/tinacms/commit/00a8b826d0f7bd663f5d9069e487606f71b98cfe) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - Drop the deprecated `crypto-js` dependency

  `@tinacms/cli` used it in one place, to generate the default `NEXTAUTH_SECRET` offered during `tinacms init`. `crypto.lib.WordArray.random(16).toString()` is replaced with `randomBytes(16).toString('hex')` from `node:crypto`, which produces the same 32-character hex string. `tinacms` declared the dependency without ever importing it.

- Updated dependencies [[`e24fc0e`](https://github.com/tinacms/tinacms/commit/e24fc0eef00ecd4facdcbcdc78548fa8d78627e7), [`195087d`](https://github.com/tinacms/tinacms/commit/195087de7e617d9d91b06709db869787ac0c800f), [`d7cdea7`](https://github.com/tinacms/tinacms/commit/d7cdea75219702574fa78b6adcc90c368e4e71eb), [`00a8b82`](https://github.com/tinacms/tinacms/commit/00a8b826d0f7bd663f5d9069e487606f71b98cfe), [`00a8b82`](https://github.com/tinacms/tinacms/commit/00a8b826d0f7bd663f5d9069e487606f71b98cfe), [`00a8b82`](https://github.com/tinacms/tinacms/commit/00a8b826d0f7bd663f5d9069e487606f71b98cfe), [`e24fc0e`](https://github.com/tinacms/tinacms/commit/e24fc0eef00ecd4facdcbcdc78548fa8d78627e7), [`8d94e35`](https://github.com/tinacms/tinacms/commit/8d94e354d9bb62ce52defb56c1e25ac114b0d971), [`5544a42`](https://github.com/tinacms/tinacms/commit/5544a4225fd131fdb46c0464e8f31e4c4e0fa742), [`e24fc0e`](https://github.com/tinacms/tinacms/commit/e24fc0eef00ecd4facdcbcdc78548fa8d78627e7), [`4d08c25`](https://github.com/tinacms/tinacms/commit/4d08c2546f96fa7b8fbef48b19e19c45e24b44d5), [`37ca62b`](https://github.com/tinacms/tinacms/commit/37ca62b66aadb2cb80daa280a25a390c0bc2e4af), [`e24fc0e`](https://github.com/tinacms/tinacms/commit/e24fc0eef00ecd4facdcbcdc78548fa8d78627e7), [`37ca62b`](https://github.com/tinacms/tinacms/commit/37ca62b66aadb2cb80daa280a25a390c0bc2e4af)]:
  - tinacms@3.12.1
  - @tinacms/app@2.5.12
  - @tinacms/graphql@2.4.10
  - @tinacms/metrics@2.1.2
  - @tinacms/search@1.2.24
  - @tinacms/schema-tools@2.9.0

## 2.6.0

### Minor Changes

- [#7391](https://github.com/tinacms/tinacms/pull/7391) [`ece366b`](https://github.com/tinacms/tinacms/commit/ece366bd5aa86e048d22f829319e41fe3d1267ba) Thanks [@Aibono1225](https://github.com/Aibono1225)! - Add a Rename action to the Media Manager, backed by the local dev server.

  Selecting a file in the media preview now offers Rename alongside Insert and Delete. The modal edits the basename, keeps the extension, previews the sanitised result using the same rules uploads apply, and reports collisions and missing files specifically instead of a generic failure. Every open media picker refreshes afterwards, and pickers previewing the renamed file follow it to its new path.

  Renaming does **not** update content that already references the old path — the modal says so explicitly.

  The action only appears when the media store implements `rename`. `TinaMediaStore` implements it for local development via a new `POST /media/rename` route on the CLI dev server; TinaCloud, static and self-hosted repo-media stores do not advertise it, so the action stays hidden there rather than failing on click. Third-party stores (S3, Cloudinary, DigitalOcean Spaces, Azure) can opt in by implementing `MediaStore.rename`.

  `MediaManager.rename()` dispatches `media:rename:start`, `media:rename:success` and `media:rename:failure`.

- [#7323](https://github.com/tinacms/tinacms/pull/7323) [`4a19d66`](https://github.com/tinacms/tinacms/commit/4a19d669b069c0af959c6461cd60b5910aea6512) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - Add media-manager search and a folder/file filter, and refresh the grid.

  Search filters the library by file path (debounced, recursive across folders); the `All | Folders | Files` toggle narrows the view. Folders and files render in labelled sections, files show a type badge (JPEG/PNG/MP4…), and videos show a play overlay.

  Search works against both TinaCloud media and local dev media. The local dev-server media endpoint (`@tinacms/cli`) now honours a `search` query param, matching paths recursively within the requested folder (case-insensitive) and staying within the media root. Matching is on the folder-relative path, so a folder name matches the files beneath it, and matching folders surface as their own folder results (local dev media; TinaCloud parity to follow). Results are paginated with the same `limit`/`cursor` contract as an unfiltered listing.

  The search box is opt-in per media store via a new `searchable` flag on the `MediaStore` interface. The default (TinaCloud/local) store sets it; a custom or self-hosted store shows the box only once it sets `searchable` and reads `options.search` in its `list()`, so stores that don't support search don't get a box that returns unfiltered results.

  Also fixes the breadcrumb rendering a duplicate root crumb — and Back not returning to the root — for folder names that carry a trailing slash.

- [#7392](https://github.com/tinacms/tinacms/pull/7392) [`4b7d9b9`](https://github.com/tinacms/tinacms/commit/4b7d9b9f116f7f649aae1a573c838a663f97d99d) Thanks [@brookjeynes-ssw](https://github.com/brookjeynes-ssw)! - feat: add tina-markdown web component
  feat: add visual-editing library for web components

- [#7283](https://github.com/tinacms/tinacms/pull/7283) [`1c89c44`](https://github.com/tinacms/tinacms/commit/1c89c44f377a56e9637d719d781ba2281ff56e37) Thanks [@kulesy](https://github.com/kulesy)! - `tinacms dev` and `tinacms build` now warn at startup when the `tinacms`, `@tinacms/graphql`, or `@tinacms/schema-tools` versions resolved from the project don't satisfy the ranges the CLI was published with, or when two different copies of `tinacms` are installed. A held-back package (stale lockfile entry, partial upgrade, pnpm `minimumReleaseAge`) previously failed silently: the admin built fine but served an older `tinacms` where newer documented features were missing.

### Patch Changes

- [#7297](https://github.com/tinacms/tinacms/pull/7297) [`f74e2d9`](https://github.com/tinacms/tinacms/commit/f74e2d90974e59973bbbfcf4cf118adc4726a17e) Thanks [@wicksipedia](https://github.com/wicksipedia)! - Bump `vite` off the EOL 4.x line (`^4.5.9`, resolving to the last-ever `4.5.14`) to `^6.4.3`, and `@vitejs/plugin-react` 3 → 4, closing several path-traversal / file-disclosure advisories that were never backported to vite 4.x.

  **Dev server:** Vite 6 serves its dev endpoints (`@vite/client`, `@react-refresh`, and the SPA entry) under the configured `base` — Vite 4 served them at the server root. The injected dev HTML now prefixes those URLs with the admin base path, so `tinacms dev` loads the editor again instead of failing with "Failed loading TinaCMS assets".

  **esbuild:** the `esbuild` catalog pin moves `^0.24.2` → `^0.25.0` to match the version vite 6 bundles, so `@tinacms/cli` installs a single esbuild native binary instead of two.

  **Other fallout from the majors:** `@vitejs/plugin-react` 4 removed the `fastRefresh` option, so Fast Refresh is now always on in `tinacms dev` (it had been explicitly disabled) — if editor HMR misbehaves, that's the knob that changed. `splitVendorChunkPlugin` (deprecated since Vite 5.2.7, still exported in 6.4.3) is deliberately dropped from the build config as a simplification — the admin build now emits a single bundle with no separate vendor chunk, unless a `manualChunks` split is reinstated. The `process.env` define switches from a `new Object(...)` wrapper to a plain JSON literal, since esbuild ≥0.25 (bundled by vite 6) rejects the old form. The Node.js floor for the `tinacms` binary rises from 14.18 to 18, matching vite 6's engine requirement.

- [#7285](https://github.com/tinacms/tinacms/pull/7285) [`c87b028`](https://github.com/tinacms/tinacms/commit/c87b0282b98f7a8e3ebafd7594914856c8692758) Thanks [@kulesy](https://github.com/kulesy)! - Capture CLI telemetry as anonymous events so builds no longer create a single-use person profile per run

- [#7228](https://github.com/tinacms/tinacms/pull/7228) [`74ea991`](https://github.com/tinacms/tinacms/commit/74ea9912a78a284779ddd81697ab5cdeca762ff8) Thanks [@wicksipedia](https://github.com/wicksipedia)! - Move graphql-codegen to its current majors (~33 MB).

  `@graphql-codegen/plugin-helpers@7` drops lodash entirely. Before this, the CLI declared `plugin-helpers` directly at `^7.0.1` while the five codegen plugins it uses all wanted `^5` — so our pin took the hoisted slot and each plugin nested its own copy, each dragging a `lodash` pinned to `~4.17.0` that couldn't use the hoisted `4.18.1` either. Six copies of `plugin-helpers` and six of `lodash`, all but one identical. **Now one of each.**

  Three things v7 needs, all handled here:
  - **jest couldn't load it.** codegen v6's CJS build `require()`s `auto-bind@5`, which is ESM-only. Node 22 can do that; jest's module registry can't, and jest doesn't transform `node_modules`. Babel now down-levels that one package.
  - **`@graphql-inspector/core` v6** makes `ChangeType` a const rather than an enum; the type is `TypeOfChangeType`.
  - **codegen v5+ stops exporting `Exact`** from the generated `types.ts`, and defaults unmapped scalars to `unknown` instead of `any` — which would break every `<TinaMarkdown content={data.post._body} />`, since rich-text bodies ride on the `JSON` scalar. Both are pinned back.

  No behaviour change: the generated `types.ts`, `frags.gql` and `queries.gql` are unchanged, and the kitchen-sink typechecks with zero new errors.

- [#7076](https://github.com/tinacms/tinacms/pull/7076) [`976a93c`](https://github.com/tinacms/tinacms/commit/976a93ca16f85343566b0a3e36618e7330b8d94f) Thanks [@dependabot](https://github.com/apps/dependabot)! - Bump `esbuild` to 0.28.1, picking up upstream security fixes (GHSA-g7r4-m6w7-qqqr, GHSA-gv7w-rqvm-qjhr)

- Updated dependencies [[`7df6e04`](https://github.com/tinacms/tinacms/commit/7df6e04e4b5574bf7c0ddf8aa1240716fa03d20f), [`4499dcb`](https://github.com/tinacms/tinacms/commit/4499dcb69f3bb614dda24aab9c475c5adf76b403), [`d7a1641`](https://github.com/tinacms/tinacms/commit/d7a16416b1b4bc1ba0e2aabdddcf39ed1e4135d7), [`f014558`](https://github.com/tinacms/tinacms/commit/f014558a7ece15964b3b2eda942c02fc609dc32f), [`17931b7`](https://github.com/tinacms/tinacms/commit/17931b72762afb575505c383ee6355476207a44e), [`cf75e5b`](https://github.com/tinacms/tinacms/commit/cf75e5b8dd3209203df9fe1ffbc12a9d965277f9), [`5050709`](https://github.com/tinacms/tinacms/commit/5050709dcbbc99530d6b284021c259d098d6455d), [`cf75e5b`](https://github.com/tinacms/tinacms/commit/cf75e5b8dd3209203df9fe1ffbc12a9d965277f9), [`bd4df92`](https://github.com/tinacms/tinacms/commit/bd4df92a7e00bd74ee13eaf9f9b584fbb1a864ab), [`566f977`](https://github.com/tinacms/tinacms/commit/566f9775bc306f1a41806a29eb22182700765974), [`5f14d96`](https://github.com/tinacms/tinacms/commit/5f14d96fdba3d7a143827fc1cac9c7964c3f9b01), [`b6199da`](https://github.com/tinacms/tinacms/commit/b6199da1eeea7de01d5216c9b50c9e158440f891), [`ece366b`](https://github.com/tinacms/tinacms/commit/ece366bd5aa86e048d22f829319e41fe3d1267ba), [`4a19d66`](https://github.com/tinacms/tinacms/commit/4a19d669b069c0af959c6461cd60b5910aea6512), [`4b7d9b9`](https://github.com/tinacms/tinacms/commit/4b7d9b9f116f7f649aae1a573c838a663f97d99d), [`5112e60`](https://github.com/tinacms/tinacms/commit/5112e60bd0c98f6de36f63dbf068d252993e586f), [`8c8e297`](https://github.com/tinacms/tinacms/commit/8c8e297efb12324f23785a5f8f7acbceeb3f0a4a)]:
  - @tinacms/app@2.5.11
  - tinacms@3.12.0
  - @tinacms/schema-tools@2.9.0
  - @tinacms/graphql@2.4.9
  - @tinacms/metrics@2.1.1
  - @tinacms/search@1.2.23

## 2.5.6

### Patch Changes

- [#7176](https://github.com/tinacms/tinacms/pull/7176) [`5daa624`](https://github.com/tinacms/tinacms/commit/5daa62453428320d3fe33e8f549aa814a42237f1) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - Improve the error message when the CLI cannot resolve `tinacms` or a `@tinacms/*` package while building your Tina config or database. It now names the package that failed, reports the directory Tina searched from, and points at parent-directory package-manager files (`package.json`, `node_modules`, `yarn.lock`, `.pnp.cjs`) that can hijack module resolution. esbuild package resolution is also anchored at the project root.

- [#7213](https://github.com/tinacms/tinacms/pull/7213) [`056ffc2`](https://github.com/tinacms/tinacms/commit/056ffc22dc87b0040281054f4140c6260c22ea1f) Thanks [@wicksipedia](https://github.com/wicksipedia)! - Publish internal package references as ranges instead of exact versions.

  Internal dependencies were declared as `workspace:*`, which pnpm expands to an **exact version** when publishing (`"tinacms": "3.10.0"`), not a range. An exact pin cannot deduplicate against the version a consumer has already installed, so npm nests a second — and third — complete copy of `tinacms` and its dependency tree. In a stock Astro + TinaCMS blog this produced three copies of `tinacms`, three of `mermaid` (186 MB), five of `date-fns` (151 MB), and four of `typescript` (88 MB): about **320 MB of duplication**.

  The same expansion applied to `peerDependencies`, so packages such as `next-tinacms-cloudinary` and `tinacms-authjs` published `"tinacms": "3.10.0"` as a _peer_ — requiring consumers to have that exact version or hit an `ERESOLVE` conflict, and forcing a republish of every dependent on each `tinacms` release.

  Switching these to `workspace:^` publishes them as caret ranges (`^3.10.0`), which deduplicate normally and let `onlyUpdatePeerDependentsWhenOutOfRange` do its job.

- Updated dependencies [[`711ba30`](https://github.com/tinacms/tinacms/commit/711ba30f6e8955bbcea134fd22a5b498b7734325), [`908fe7d`](https://github.com/tinacms/tinacms/commit/908fe7ddc1c01a2c091f1e4f3c1b00f3696577b4), [`566af78`](https://github.com/tinacms/tinacms/commit/566af78ded66891edeb6fdf928b6543d45ac76fd), [`b8df6ee`](https://github.com/tinacms/tinacms/commit/b8df6eeee85b603406d204042a5ef95d49e8a9cf), [`59efccc`](https://github.com/tinacms/tinacms/commit/59efcccd3f1713870e40ebd9db25659cd6357237), [`056ffc2`](https://github.com/tinacms/tinacms/commit/056ffc22dc87b0040281054f4140c6260c22ea1f)]:
  - tinacms@3.11.0
  - @tinacms/app@2.5.10
  - @tinacms/graphql@2.4.9
  - @tinacms/search@1.2.23

## 2.5.5

### Patch Changes

- Updated dependencies []:
  - @tinacms/app@2.5.9
  - @tinacms/graphql@2.4.8
  - tinacms@3.10.1
  - @tinacms/search@1.2.22

## 2.5.4

### Patch Changes

- [#7168](https://github.com/tinacms/tinacms/pull/7168) [`0a927a4`](https://github.com/tinacms/tinacms/commit/0a927a4f8d228dd05ee7ca4be32899bc190e73af) Thanks [@Aibono1225](https://github.com/Aibono1225)! - Security fix: TinaCloud authorization is now scoped to the site's own configured clientID instead of a value read from the request. `isAuthorized` takes an optional `expectedClientID` (falling back to `NEXT_PUBLIC_TINA_CLIENT_ID`) and refuses when neither resolves. `TinaCloudBackendAuthProvider`, the `next-tinacms-azure` adapter, and the `tinacms init` template all pass the site clientID through.

  **Action required (self-hosted).** Authorization now fails closed when the site's clientID cannot be resolved at runtime. Ensure `NEXT_PUBLIC_TINA_CLIENT_ID` is present in the server runtime (not only inlined at build time), or pass the clientID explicitly to `TinaCloudBackendAuthProvider(...)` and to media-store `authorized` callbacks, e.g. `isAuthorized(req, process.env.NEXT_PUBLIC_TINA_CLIENT_ID)`. If it cannot be resolved, backend and media authorization will return 401.

## 2.5.3

### Patch Changes

- [#7157](https://github.com/tinacms/tinacms/pull/7157) [`aef9de0`](https://github.com/tinacms/tinacms/commit/aef9de0dabff72e0815ea6dfc03ce720dd8c4a7b) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - Bump `@tailwindcss/typography` to 0.5.20

- Updated dependencies [[`c809733`](https://github.com/tinacms/tinacms/commit/c809733ce8037d81937e81f0c8781a6cf222099b), [`3a1b39a`](https://github.com/tinacms/tinacms/commit/3a1b39ad9a2bbeb82a539fbca6985d5b714238dd), [`de4a807`](https://github.com/tinacms/tinacms/commit/de4a80771e83afa8502f834227351cff54c5f236), [`8497110`](https://github.com/tinacms/tinacms/commit/8497110ada7554f97807ce7a09a3624b5efc5713), [`22d0c0d`](https://github.com/tinacms/tinacms/commit/22d0c0d095b79e116677a798d07b35591ccb816e), [`5148d67`](https://github.com/tinacms/tinacms/commit/5148d679049bc53e34b287a586bc721db7cb7710), [`ff10e65`](https://github.com/tinacms/tinacms/commit/ff10e657e48f1acc67cafd3e1a99bef23c8ac419), [`b53a51c`](https://github.com/tinacms/tinacms/commit/b53a51c92ee8ddecbb654f5b57c7d10673a06626)]:
  - tinacms@3.10.0
  - @tinacms/schema-tools@2.8.3
  - @tinacms/graphql@2.4.7
  - @tinacms/app@2.5.8
  - @tinacms/search@1.2.21

## 2.5.2

### Patch Changes

- [#7111](https://github.com/tinacms/tinacms/pull/7111) [`211997c`](https://github.com/tinacms/tinacms/commit/211997cdb53cbd43638bdee999faa65375cfc260) Thanks [@Aibono1225](https://github.com/Aibono1225)! - Reject cross-origin state-changing requests on the dev server. Previously the `cors` middleware only suppressed response headers, so an attacker-controlled page could still drive a cross-origin multipart upload to completion (writing files into the media root). State-changing routes (`/media/upload`, `/media` DELETE, `searchIndex` POST/DELETE, and `/graphql` POST) now reject disallowed origins server-side with a 403.

- [#7113](https://github.com/tinacms/tinacms/pull/7113) [`4ce8757`](https://github.com/tinacms/tinacms/commit/4ce87576055729fe66bf0e0da465ccec7950fc16) Thanks [@Aibono1225](https://github.com/Aibono1225)! - Remove the unused legacy Express dev server (`src/server`). It was superseded by the Vite-based dev server years ago and is no longer reachable from the CLI. Its compiled output was still being published and deep-importable as `@tinacms/cli/dist/server`, exposing an un-gated media upload handler; deleting it removes that dead code path. The active `tinacms dev` server is unaffected.

- [#7088](https://github.com/tinacms/tinacms/pull/7088) [`d44558e`](https://github.com/tinacms/tinacms/commit/d44558e9b4502d4f4fc2c970d22985339fe2b6ce) Thanks [@Aibono1225](https://github.com/Aibono1225)! - Fix media upload/delete paths to prevent access to storage keys outside mediaRoot.

- [#7095](https://github.com/tinacms/tinacms/pull/7095) [`39c06f7`](https://github.com/tinacms/tinacms/commit/39c06f7c21cac7dfd94ff6acfcdeec7117989773) Thanks [@Aibono1225](https://github.com/Aibono1225)! - Harden npm publish pipeline and package manifests

- Updated dependencies [[`c1994b3`](https://github.com/tinacms/tinacms/commit/c1994b36907710aeb36fd114fa6d0a8a0e1210d0), [`e74a7d6`](https://github.com/tinacms/tinacms/commit/e74a7d62ee1dce7386b5aaf5ebaf569d3adcd247), [`caadf1f`](https://github.com/tinacms/tinacms/commit/caadf1f68ec602277bcd4225a69c13fdc5402f7b), [`5ba482b`](https://github.com/tinacms/tinacms/commit/5ba482b9c10d76ea7f7bea2a442a8999824736a8), [`8a86ffa`](https://github.com/tinacms/tinacms/commit/8a86ffa045af8ff6dfa0ebc2775cf3b7b810d238), [`19fcbdd`](https://github.com/tinacms/tinacms/commit/19fcbdd90a33a66c437b0f91e325a8609022e0cc), [`871ce31`](https://github.com/tinacms/tinacms/commit/871ce31531d3d7dc379ec7d58cf427984dd6620a), [`d44558e`](https://github.com/tinacms/tinacms/commit/d44558e9b4502d4f4fc2c970d22985339fe2b6ce), [`39c06f7`](https://github.com/tinacms/tinacms/commit/39c06f7c21cac7dfd94ff6acfcdeec7117989773), [`4801b21`](https://github.com/tinacms/tinacms/commit/4801b21f31455d3ce6cb33e6233148caba9921c6)]:
  - tinacms@3.9.4
  - @tinacms/schema-tools@2.8.2
  - @tinacms/app@2.5.7
  - @tinacms/graphql@2.4.6
  - @tinacms/search@1.2.20
  - @tinacms/metrics@2.1.1

## 2.5.1

### Patch Changes

- Updated dependencies [[`42760d8`](https://github.com/tinacms/tinacms/commit/42760d8f5afd201107e27e274308af37f96ba8d0), [`c491fc5`](https://github.com/tinacms/tinacms/commit/c491fc55e612725f5d775eeb1fdf3f8ba82314fa)]:
  - tinacms@3.9.3
  - @tinacms/app@2.5.6
  - @tinacms/graphql@2.4.5
  - @tinacms/search@1.2.19

## 2.5.0

### Minor Changes

- [#7049](https://github.com/tinacms/tinacms/pull/7049) [`29a0e2e`](https://github.com/tinacms/tinacms/commit/29a0e2e43790af89408453a3a0ba9f77c31648df) Thanks [@0xharkirat](https://github.com/0xharkirat)! - Add **Astro** as a first-class framework in `tinacms init` (now listed first). Selecting Astro:
  - auto-sets the public assets folder to `public` (no prompt) and wraps the `package.json` `dev`/`build` scripts (`tinacms dev -c "astro dev"`, `tinacms build && astro build`)
  - installs `@tinacms/astro` plus an `@astrojs/node` adapter **pinned to the project's Astro major** (node 9 for Astro 5, node 10 for Astro 6), and matched `react`/`react-dom` (`^18.3.1`) as **dev dependencies** — the site stays React-free, but the admin SPA is built with React and a bare Astro project ships none (skipped when the project already declares both)
  - wires `astro.config` for SSR + visual editing, or — when your config is already customized — prints exactly what to add
  - scaffolds a self-contained, **fully editable** visual-editing demo at `/tinacms-demo`: a dark hero whose eyebrow, headline, tagline, and both call-to-action buttons (label + link) are all click-to-edit, with scoped styles and a procedural SVG starfield (no CSS framework or image assets). CMS-editable button links are passed through `sanitizeHref`.

  The demo is scaffolded automatically with no opt-in (mirroring the Next.js init demo), and is skipped during Forestry migrations.

  `init` also makes clear it adds Tina to an **existing** site: it points to `npx create-tina-app@latest` for new projects and stops early (with that pointer) when run in a folder that has no `package.json`.

### Patch Changes

- Updated dependencies [[`95b7523`](https://github.com/tinacms/tinacms/commit/95b75237cb91ec3dc5dac9ce52359f9786072502), [`c931f18`](https://github.com/tinacms/tinacms/commit/c931f18a19c292cd89530e41b71da8fcd90c8415)]:
  - @tinacms/app@2.5.5
  - @tinacms/graphql@2.4.4
  - @tinacms/search@1.2.18
  - tinacms@3.9.2

## 2.4.4

### Patch Changes

- Updated dependencies [[`7b539b8`](https://github.com/tinacms/tinacms/commit/7b539b8e7d7d9f4451b5fd36a04d26b734f7d78e)]:
  - tinacms@3.9.1
  - @tinacms/app@2.5.4

## 2.4.3

### Patch Changes

- [#7006](https://github.com/tinacms/tinacms/pull/7006) [`77665ae`](https://github.com/tinacms/tinacms/commit/77665ae73dd4f9563d339535e76fa811a8abdfbb) Thanks [@18-th](https://github.com/18-th)! - Harden Forestry migration code generation against untrusted input

- Updated dependencies [[`a8dd9af`](https://github.com/tinacms/tinacms/commit/a8dd9af056b17a8faeaa621bbf7722a62b396cf8), [`916bd43`](https://github.com/tinacms/tinacms/commit/916bd43de1b563854fac65a74ecf04f946ebda56), [`b9d561f`](https://github.com/tinacms/tinacms/commit/b9d561fcea56185f0f146d2bdb1b510caab180d3)]:
  - tinacms@3.9.0
  - @tinacms/app@2.5.3

## 2.4.2

### Patch Changes

- [#6946](https://github.com/tinacms/tinacms/pull/6946) [`e729ed9`](https://github.com/tinacms/tinacms/commit/e729ed917bdee9fac01cd341ccdeaed7985be405) Thanks [@Aibono1225](https://github.com/Aibono1225)! - Add regression coverage for loading self-hosted database adapters through ConfigManager.loadDatabaseFile(), including memory-level, sqlite-level, mongodb-level, and the local Tina database client path.

- Updated dependencies [[`5c216dd`](https://github.com/tinacms/tinacms/commit/5c216dd117ec5dd206c4efc68027f83cb6d2a932), [`c7b366c`](https://github.com/tinacms/tinacms/commit/c7b366c5de66b1a3f086c1f11954225e55430324), [`f7a2e5a`](https://github.com/tinacms/tinacms/commit/f7a2e5a4b90c8bb5890d62953907cb939b341918)]:
  - @tinacms/graphql@2.4.3
  - tinacms@3.8.4
  - @tinacms/schema-tools@2.8.1
  - @tinacms/search@1.2.17
  - @tinacms/app@2.5.2

## 2.4.1

### Patch Changes

- Updated dependencies [[`7be8175`](https://github.com/tinacms/tinacms/commit/7be81751a6b93f785d347e759e91f024bb12c452)]:
  - @tinacms/app@2.5.1
  - tinacms@3.8.3

## 2.4.0

### Minor Changes

- [#6790](https://github.com/tinacms/tinacms/pull/6790) [`542c781`](https://github.com/tinacms/tinacms/commit/542c781b4f7a6ff5b5481bd88329f60c9bf3b57d) Thanks [@Ben0189](https://github.com/Ben0189)! - Fix native SQLite (and other native CJS adapters) crashing the ESM database build, plus surrounding cleanup work.

  **The bug.** Since Tina v3's December 2025 ESM migration, bundling `tina/database.ts` with esbuild — and writing the output to `os.tmpdir()` — left users wedged between two failure modes: bundling native modules like `better-sqlite3` crashed with `__filename is not defined`, and externalizing them couldn't resolve `node_modules` from `/tmp/`. See #6675.

  **What changed:**
  - `loadDatabaseFile` and `loadConfigFile` now write esbuild output to `<project>/tina/__generated__/.cache/<timestamp>/` instead of `os.tmpdir()`, so Node's resolver can walk up to the project's `node_modules` at runtime.
  - `better-sqlite3` is externalized so Node loads it as CJS where `__filename` exists.
  - The build cache is swept on startup (clears residue from crashed prior runs), and each per-build subdir + its now-empty timestamp parent are removed after the dynamic-import resolves.
  - Read-only project mounts (Docker `:ro` volumes, AWS Lambda's `/var/task`, sandboxed CI runners) now fail with an actionable error explaining the cause and resolution, instead of a cryptic mid-build `EACCES`.
  - New `defineConfig` field: `build.externalDependencies?: string[]`. Users with custom native adapters outside the baseline can extend the externalize list from their config:

    ```ts
    // tina/config.ts
    export default defineConfig({
      build: {
        publicFolder: "public",
        outputFolder: "admin",
        externalDependencies: ["my-custom-native-adapter"],
      },
      // ...
    });
    ```

    Externalized packages must be installed in the project's `node_modules` so Node can resolve them at runtime.

  - `tina init` now adds `tina/__generated__` to `.gitignore` for new projects (and existing projects without it).

### Patch Changes

- [#6841](https://github.com/tinacms/tinacms/pull/6841) [`c8b4ecb`](https://github.com/tinacms/tinacms/commit/c8b4ecbf6c1a70ac594db4eccf25956ec2153ad9) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - Track `tinacms build` invocations + outcomes in PostHog. Replaces the `metrics.tina.io` event for this command. Opt-out via `--noTelemetry` is unchanged.

- [#6950](https://github.com/tinacms/tinacms/pull/6950) [`8ac0776`](https://github.com/tinacms/tinacms/commit/8ac0776dea0c0650a5e5098c143b24c17fc25b8e) Thanks [@RonGamzu](https://github.com/RonGamzu)! - Fix typos: rename misspelled `notifiySubscribers` to `notifySubscribers` and correct "Error occured" to "Error occurred" in CLI error messages

- [#6864](https://github.com/tinacms/tinacms/pull/6864) [`638b47a`](https://github.com/tinacms/tinacms/commit/638b47aa7c11308bc0b93fbc40794b40a53b44e0) Thanks [@kulesy](https://github.com/kulesy)! - Extract the database-bundle esbuild options out of `loadDatabaseFile()` into a pure `buildDatabaseEsbuildConfig()` helper, and add unit tests covering the externalize / output-path contracts.

  The helper guarantees:
  - `external` includes `better-sqlite3` (and whatever else the caller passes)
  - `packages: 'external'` is never set (broad-externalize would break user-side named imports of CJS UMD packages like `sqlite-level` v1 and `mongodb-level`)
  - `outfile` is forwarded unchanged from the caller (caller is responsible for putting it inside the project tree via `prepareCacheLocation()`)
  - The fixed esbuild options (`bundle`, `platform: 'node'`, `format: 'esm'`, `createRequire` banner, loader map) are stable

  Closes the regression-test gap left by the architectural fix in #6790.

- Updated dependencies [[`0509095`](https://github.com/tinacms/tinacms/commit/0509095601fedc87f05a622e219e6414ef51a6b6), [`542c781`](https://github.com/tinacms/tinacms/commit/542c781b4f7a6ff5b5481bd88329f60c9bf3b57d), [`33feeac`](https://github.com/tinacms/tinacms/commit/33feeacf6585be2736a0a14c5a800c1b6db34e44), [`8ac0776`](https://github.com/tinacms/tinacms/commit/8ac0776dea0c0650a5e5098c143b24c17fc25b8e), [`d622ac5`](https://github.com/tinacms/tinacms/commit/d622ac5c0205adfc1b5cd8fe5f42045e579029c3), [`a8c8f08`](https://github.com/tinacms/tinacms/commit/a8c8f08012d30c5ed0df67ad2b04b805a9434784), [`b9eaf61`](https://github.com/tinacms/tinacms/commit/b9eaf61c28c25814ae65b5fbe72d5b33df0b3596), [`cf73a11`](https://github.com/tinacms/tinacms/commit/cf73a115c3a58fac26e2518734dd3cb49133260d), [`4757225`](https://github.com/tinacms/tinacms/commit/475722599ff350b45bfdb4f7a6af2e37d33c81c3)]:
  - @tinacms/app@2.5.0
  - @tinacms/schema-tools@2.8.0
  - tinacms@3.8.2
  - @tinacms/search@1.2.16
  - @tinacms/graphql@2.4.2

## 2.3.1

### Patch Changes

- [#6850](https://github.com/tinacms/tinacms/pull/6850) [`629af08`](https://github.com/tinacms/tinacms/commit/629af08dc4b6dbe7ed652cbc5dfd55699b0fffa9) Thanks [@18-th](https://github.com/18-th)! - Fix the generated `client.ts` / `databaseClient.ts` `./types` import so it satisfies both TypeScript strict mode and Node native ESM. The generated import is now `import { queries } from "./types.js"` unconditionally, and the CLI emits a co-resident `types.js` alongside `types.ts` for TypeScript projects. Modern TS module resolution (`bundler` / `node16` / `nodenext`) rewrites the `.js` import back to `types.ts` at compile time, so type checking still sees the `.ts` source and `allowImportingTsExtensions` is not required, while Node ESM consumers resolve the on-disk `.js` file at runtime.

- Updated dependencies [[`890108d`](https://github.com/tinacms/tinacms/commit/890108dd6c1a88a1c5531cf397514c34712d13bd)]:
  - @tinacms/graphql@2.4.1
  - @tinacms/search@1.2.15
  - tinacms@3.8.1
  - @tinacms/app@2.4.8

## 2.3.0

### Minor Changes

- [#6738](https://github.com/tinacms/tinacms/pull/6738) [`4d0c37a`](https://github.com/tinacms/tinacms/commit/4d0c37a8a50b211b7c5070c370faa369ee5d260d) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - Stop writing generated files (`_schema.json`, `_graphql.json`, `_lookup.json`, `tina-lock.json`) to the content repo when `localContentPath` is set. Generated files now live only in the generator repo's `tina/__generated__/`. The content repo is no longer required to contain a `tina/` folder. `FilesystemBridge.get` / `put` / `delete` now route `tina/__generated__/` and `.tina/__generated__/` paths to `rootPath` (the generator) instead of `outputPath` (the content root). Closes [tinacms/tinacloud#3295](https://github.com/tinacms/tinacloud/issues/3295).

  ### ⚠️ Rollout gate

  **This release must not be promoted to the `@latest` dist-tag until TinaCloud prod has deployed [tinacms/tinacloud#3403](https://github.com/tinacms/tinacloud/issues/3403).** Pre-#3403 TinaCloud reads `tina-lock.json` from the content repo on generator pushes; shipping this change before the server-side fix breaks every existing multi-repo user's indexing.

  ### Migration notes for existing multi-repo projects

  After upgrading (and once TinaCloud prod is on #3403):
  - **Stale `tina/` folder in your content repo.** Pre-upgrade builds committed `tina/__generated__/*` and `tina/tina-lock.json` to the content repo. Nothing updates or reads those files any more. They are safe — and recommended — to delete from the content repo in a single cleanup commit.
  - **`ConfigManager.generatedFolderPathContentRepo` is removed.** If any custom CLI code, plugins, or scripts referenced this field, they will fail at type-check or runtime. Use `generatedFolderPath` — it has always been the generator-relative path.
  - **`ConfigManager.getTinaFolderPath` no longer accepts an `isContentRoot` option.** The content root never needs a `tina/` folder now, so the option was removed. If any custom code called `getTinaFolderPath(path, { isContentRoot: true })`, drop the second argument.
  - **`FilesystemBridge` behavior change for `tina/__generated__/` paths.** In multi-repo setups, bridge reads/writes of paths under `tina/__generated__/` or `.tina/__generated__/` now resolve against the generator (`rootPath`) rather than the content repo (`outputPath`). If you have custom bridge subclasses or code that relied on these paths resolving to the content repo, update it.
  - **Generated `client.ts` / `database-client.ts` now import `./types` extensionless** (was `./types.ts`) for TypeScript projects. Avoids requiring `allowImportingTsExtensions: true` in consumer tsconfigs, which broke the build under Next.js 15.5+ defaults. JS projects still import `./types.js` (Node ESM requires the extension).

### Patch Changes

- Updated dependencies [[`723632b`](https://github.com/tinacms/tinacms/commit/723632b050b1e9502c46215fd6e8e548cc108ac0), [`95758a0`](https://github.com/tinacms/tinacms/commit/95758a0ad31ec96aa652f247211a769e82a37cbb), [`eafb1ff`](https://github.com/tinacms/tinacms/commit/eafb1ffbd78267838f6939b3e993efc37c05cb2e), [`4d0c37a`](https://github.com/tinacms/tinacms/commit/4d0c37a8a50b211b7c5070c370faa369ee5d260d), [`9e7eba9`](https://github.com/tinacms/tinacms/commit/9e7eba9f290c935cd56569421de88b5adfac65d8)]:
  - tinacms@3.8.0
  - @tinacms/graphql@2.4.0
  - @tinacms/metrics@2.1.0
  - @tinacms/app@2.4.7
  - @tinacms/search@1.2.14

## 2.2.6

### Patch Changes

- [#6770](https://github.com/tinacms/tinacms/pull/6770) [`3da4588`](https://github.com/tinacms/tinacms/commit/3da45887c23da552a4bd994154eeaaf8990065f7) Thanks [@zaidkhatri-dev](https://github.com/zaidkhatri-dev)! - - Improved error handling for file and folder operations: errors are now shown as clear notifications in the UI rather than just logging to the console.
  - Fixed an issue where renaming a document to an already existing filename would silently fail; this now correctly triggers an error alert in the UI.

- [#6739](https://github.com/tinacms/tinacms/pull/6739) [`7f66caa`](https://github.com/tinacms/tinacms/commit/7f66caab15d6cf2ea5d68afbc00db2b700c21aab) Thanks [@galsakuri](https://github.com/galsakuri)! - Fix missing .js extension on ./types import in generated client.ts and databaseClient.ts

- [#6758](https://github.com/tinacms/tinacms/pull/6758) [`63234a1`](https://github.com/tinacms/tinacms/commit/63234a1aca7d7f0a86aaa0de4565428460f466c3) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - ⚕️ adds `tinacms doctor` in CLI to check a project's direct TinaCMS package dependencies against the npm latest dist-tag

- [#6776](https://github.com/tinacms/tinacms/pull/6776) [`c9e08ef`](https://github.com/tinacms/tinacms/commit/c9e08efc71bac7ba4e136a04990ced1b8be348e3) Thanks [@kulesy](https://github.com/kulesy)! - Warn when a project still uses the legacy `.tina/` config folder. `tina-lock.json` is only generated for the new `tina/` layout, and TinaCloud requires it to index the schema, so projects on the legacy layout were silently failing the Project Setup Checklist. The warning fires once per CLI run from `dev`, `build`, and any other command that loads the config.

- Updated dependencies [[`3e4dcc7`](https://github.com/tinacms/tinacms/commit/3e4dcc76d5fb89ec900b778cb7e82f3aa3ed6501), [`38cbec7`](https://github.com/tinacms/tinacms/commit/38cbec7b1b204f395f4e6e97c4bab6edc7296439), [`3da4588`](https://github.com/tinacms/tinacms/commit/3da45887c23da552a4bd994154eeaaf8990065f7), [`b37187d`](https://github.com/tinacms/tinacms/commit/b37187d46b6e1a274db7ab79372f02aaa2ef992d), [`75f69a6`](https://github.com/tinacms/tinacms/commit/75f69a6476ff98614ae8cb910bcedb5fe52331e2), [`556a162`](https://github.com/tinacms/tinacms/commit/556a16255df4b48df69c14133ee6530b68dd9131), [`84ec7ad`](https://github.com/tinacms/tinacms/commit/84ec7adea7a1d8015cf1430fe804886493c5ae21), [`28b869a`](https://github.com/tinacms/tinacms/commit/28b869a0d2c9b2a608e1076b6dea24bd3e01ac31)]:
  - tinacms@3.7.6
  - @tinacms/graphql@2.3.1
  - @tinacms/schema-tools@2.7.4
  - @tinacms/search@1.2.13
  - @tinacms/app@2.4.6
  - @tinacms/metrics@2.0.1

## 2.2.5

### Patch Changes

- [#6721](https://github.com/tinacms/tinacms/pull/6721) [`a85b1c0`](https://github.com/tinacms/tinacms/commit/a85b1c0ff44d8c214be47f89531beaf0e9dc234c) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - Add runtime Zod validation for the `localContentPath` Tina config field (rejects non-string and empty-string values) in the CLI's content-root resolver. Extract content-root resolution out of `processConfig` into a standalone, unit-testable `resolveContentRootPath` function that preserves existing behaviour (falls back to `rootPath` with a warning when the configured directory is missing). `localContentPath` is deliberately excluded from `tinaConfigZod` so it does not leak into the hashed `_schema.json` and break the server-schema match check for projects that set it. Closes [tinacms/tinacloud#3294](https://github.com/tinacms/tinacloud/issues/3294).

- Updated dependencies [[`01e6e4b`](https://github.com/tinacms/tinacms/commit/01e6e4b08e52d777c0c07d4448930cfa5599a6bc), [`a85b1c0`](https://github.com/tinacms/tinacms/commit/a85b1c0ff44d8c214be47f89531beaf0e9dc234c)]:
  - @tinacms/graphql@2.3.0
  - @tinacms/schema-tools@2.7.3
  - @tinacms/search@1.2.12
  - tinacms@3.7.5
  - @tinacms/app@2.4.5

## 2.2.4

### Patch Changes

- [#6720](https://github.com/tinacms/tinacms/pull/6720) [`b260b5e`](https://github.com/tinacms/tinacms/commit/b260b5ed4beb5d678b9605357b99a8667fddc8de) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - Migrate docs links in shipped package code from raw `tina.io/docs/<path>` URLs to aliased `tina.io/docs/r/<alias>` URLs so the links survive future docs restructuring.

- [#6636](https://github.com/tinacms/tinacms/pull/6636) [`8f491ed`](https://github.com/tinacms/tinacms/commit/8f491ed3d309fe690d5ffb96d2a22b673e015774) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - Add `--content=local` flag to `tinacms build` for fast production builds that source content from local disk while keeping the generated client pointed at TinaCloud (so SSR/ISR routes still work at runtime). Validates against TinaCloud and forces `NODE_ENV=production` for chained sub-commands.

- Updated dependencies [[`4672251`](https://github.com/tinacms/tinacms/commit/4672251c813e51f4471f025943008d2dea700aca), [`ca725ac`](https://github.com/tinacms/tinacms/commit/ca725acb42be499c146d76b12982e05a8127f81e), [`8194482`](https://github.com/tinacms/tinacms/commit/81944822373ad2d548871b880d586492efe71f3f), [`a526f9f`](https://github.com/tinacms/tinacms/commit/a526f9f4c37a0aaefb572c9dcc562d89aa9e5c7e), [`b260b5e`](https://github.com/tinacms/tinacms/commit/b260b5ed4beb5d678b9605357b99a8667fddc8de), [`b56dad4`](https://github.com/tinacms/tinacms/commit/b56dad42d2216ac9c8f90f19b78a4951ca97a61f)]:
  - tinacms@3.7.4
  - @tinacms/graphql@2.2.5
  - @tinacms/app@2.4.4
  - @tinacms/search@1.2.11

## 2.2.3

### Patch Changes

- Updated dependencies [[`cd262b3`](https://github.com/tinacms/tinacms/commit/cd262b311c218ea4e5b5bb8abbbe54fcff3b8054), [`217bfb4`](https://github.com/tinacms/tinacms/commit/217bfb4ff2c1a61fa7b6df3ea460b192b5179bb7), [`4a8627b`](https://github.com/tinacms/tinacms/commit/4a8627b66fccf3396e790ae88fe7bb79408b4808), [`5feb18d`](https://github.com/tinacms/tinacms/commit/5feb18d0d3032bbcd6a5aad678208c0dde19bf81), [`32e145d`](https://github.com/tinacms/tinacms/commit/32e145d4859cbc710a222f2a01c55ca7b29a080b), [`d998884`](https://github.com/tinacms/tinacms/commit/d9988849ad67fb5e9d7e233c1ccca0cb0c031c3e), [`c75d871`](https://github.com/tinacms/tinacms/commit/c75d87121224f91dc4e5e2aa8af60b0881b87a5b)]:
  - @tinacms/schema-tools@2.7.2
  - @tinacms/graphql@2.2.4
  - tinacms@3.7.3
  - @tinacms/search@1.2.10
  - @tinacms/app@2.4.3

## 2.2.2

### Patch Changes

- Updated dependencies [[`3569c95`](https://github.com/tinacms/tinacms/commit/3569c95c124138013b36cd30bfef4d0b02f5c57b), [`4315d73`](https://github.com/tinacms/tinacms/commit/4315d731e729857713d5f3fc6cdef2b30abd9384), [`ff1cd6f`](https://github.com/tinacms/tinacms/commit/ff1cd6fb50edc24b34f81166d7dedbfec6d22b32), [`d1ad86e`](https://github.com/tinacms/tinacms/commit/d1ad86e204e19bf5bb4811658d40d172635da3af), [`e146e92`](https://github.com/tinacms/tinacms/commit/e146e922b40cb5376c7a3adf81b44ad4cf8f1867), [`246ee27`](https://github.com/tinacms/tinacms/commit/246ee27a8e0b74baf241c6a70a1699013fc59299)]:
  - tinacms@3.7.2
  - @tinacms/schema-tools@2.7.1
  - @tinacms/app@2.4.2
  - @tinacms/graphql@2.2.3
  - @tinacms/search@1.2.9

## 2.2.1

### Patch Changes

- [#6552](https://github.com/tinacms/tinacms/pull/6552) [`f124eab`](https://github.com/tinacms/tinacms/commit/f124eabaca10dac9a4d765c9e4135813c4830955) Thanks [@wicksipedia](https://github.com/wicksipedia)! - feat: add warning in dev command when server is not restricted to localhost

- Updated dependencies [[`a40f52a`](https://github.com/tinacms/tinacms/commit/a40f52ae01fa2ef059fb983efd22aad42913b351), [`a7ebbe1`](https://github.com/tinacms/tinacms/commit/a7ebbe18a77b05c567564f8b507f76c2a2bb135e), [`f124eab`](https://github.com/tinacms/tinacms/commit/f124eabaca10dac9a4d765c9e4135813c4830955), [`519a4c2`](https://github.com/tinacms/tinacms/commit/519a4c2ca8a78274fe88549d41adbe52f7c6258b), [`71bb5c2`](https://github.com/tinacms/tinacms/commit/71bb5c2944245195397e84a6314278cb40de0e66), [`6e374e5`](https://github.com/tinacms/tinacms/commit/6e374e5975ff240807d59bfd06b3ab22264e91b1), [`039e605`](https://github.com/tinacms/tinacms/commit/039e6052a77e4cd0ae1460e33076a0fad1864019), [`d1f094b`](https://github.com/tinacms/tinacms/commit/d1f094b2d1a62e9c0580a56b8a788bc0e7a0af98)]:
  - tinacms@3.7.1
  - @tinacms/graphql@2.2.2
  - @tinacms/app@2.4.1
  - @tinacms/search@1.2.8

## 2.2.0

### Minor Changes

- [#6510](https://github.com/tinacms/tinacms/pull/6510) [`059f480`](https://github.com/tinacms/tinacms/commit/059f480697ae1af813c165df3cc8954443737488) Thanks [@Aibono1225](https://github.com/Aibono1225)! - support highlight feature in rich text editor

  ⚠️ `mark` is now a reserved MDX component name used internally for the highlight feature — custom MDX templates named `mark` will conflict with highlight and produce unexpected behavior.

### Patch Changes

- Updated dependencies [[`5a8ec36`](https://github.com/tinacms/tinacms/commit/5a8ec366d35e33bea17740a1f80f81fe152680e3), [`32d0471`](https://github.com/tinacms/tinacms/commit/32d0471356945ed9fa7b4b8b4da0937e1fafcacc), [`059f480`](https://github.com/tinacms/tinacms/commit/059f480697ae1af813c165df3cc8954443737488), [`74f12fd`](https://github.com/tinacms/tinacms/commit/74f12fda610711bd76f43c7f6d4dc890427d3b50), [`7e34861`](https://github.com/tinacms/tinacms/commit/7e34861197af6ec3488277bdfafe8297f51e1c3d)]:
  - tinacms@3.7.0
  - @tinacms/app@2.4.0
  - @tinacms/graphql@2.2.1
  - @tinacms/metrics@2.0.1
  - @tinacms/schema-tools@2.7.0
  - @tinacms/search@1.2.7

## 2.1.11

### Patch Changes

- Updated dependencies [[`3c45642`](https://github.com/tinacms/tinacms/commit/3c45642650e1a9e9fd340c62c9a5372d10f0bee7)]:
  - tinacms@3.6.3
  - @tinacms/app@2.3.30

## 2.1.10

### Patch Changes

- Updated dependencies [[`3b44e6a`](https://github.com/tinacms/tinacms/commit/3b44e6ad9bd2ff336aa8147b016de8b9bbb6f90d), [`35385f1`](https://github.com/tinacms/tinacms/commit/35385f16fe9e4cb386021445c8e1cb817a03dcd3), [`0a1049d`](https://github.com/tinacms/tinacms/commit/0a1049d4cc205af64e566cd86a00260a20fc7036), [`960181a`](https://github.com/tinacms/tinacms/commit/960181a4fd351eabdb69d5580a3ca79b0a905fcf), [`ebaa246`](https://github.com/tinacms/tinacms/commit/ebaa24655a590eef25f856e98a4bbdae7d26b2a0), [`7d544d2`](https://github.com/tinacms/tinacms/commit/7d544d22ce17fe616010c6aba63bd43c12725806), [`83ed83f`](https://github.com/tinacms/tinacms/commit/83ed83f27624134feffa0473f02b0f6f3318441b), [`8f08f49`](https://github.com/tinacms/tinacms/commit/8f08f49638edcecaf703681538fa46bbc53df982), [`13e953a`](https://github.com/tinacms/tinacms/commit/13e953a92eebcbfe2a86e12a9161ac6fe52e9236), [`168c283`](https://github.com/tinacms/tinacms/commit/168c283f0f43d601ef5ecec36062463fb5f106bf), [`c439e75`](https://github.com/tinacms/tinacms/commit/c439e759250e418c47a33eee7c9986d3b89131bf), [`9bc4f3c`](https://github.com/tinacms/tinacms/commit/9bc4f3cccb1ab88cfefcc59da7ad228d250f03d3)]:
  - tinacms@3.6.2
  - @tinacms/app@2.3.29

## 2.1.9

### Patch Changes

- Updated dependencies [[`0712649`](https://github.com/tinacms/tinacms/commit/0712649d48881f928f3399aaca88782a0a5a8f32)]:
  - @tinacms/graphql@2.2.0
  - @tinacms/search@1.2.6
  - tinacms@3.6.1
  - @tinacms/app@2.3.28

## 2.1.8

### Patch Changes

- [#6450](https://github.com/tinacms/tinacms/pull/6450) [`56d533e`](https://github.com/tinacms/tinacms/commit/56d533e610a520ba66b3e58f3a0dc03487d5d5d7) Thanks [@18-th](https://github.com/18-th)! - \* Restricted CORS on dev server to localhost by default for [GHSA-8pw3-9m7f-q734](https://github.com/tinacms/tinacms/security/advisories/GHSA-8pw3-9m7f-q734).
  - Added `server.allowedOrigins` config option for non-localhost environments.
  - Enabled Vite `server.fs.strict` with computed allow list for [GHSA-m48g-4wr2-j2h6](https://github.com/tinacms/tinacms/security/advisories/GHSA-m48g-4wr2-j2h6)
  - Bind LevelDB TCP server to 127.0.0.1
- Updated dependencies [[`f23c2a6`](https://github.com/tinacms/tinacms/commit/f23c2a6742373271531bee46ca3cca8b208c3476), [`d782ca2`](https://github.com/tinacms/tinacms/commit/d782ca209ff98ee2143c7fd83f0b793563b6de60), [`56d533e`](https://github.com/tinacms/tinacms/commit/56d533e610a520ba66b3e58f3a0dc03487d5d5d7), [`60510bb`](https://github.com/tinacms/tinacms/commit/60510bbf8d1b78cad901722d4f9003665412d71e)]:
  - tinacms@3.6.0
  - @tinacms/schema-tools@2.7.0
  - @tinacms/app@2.3.27
  - @tinacms/graphql@2.1.4
  - @tinacms/search@1.2.5

## 2.1.7

### Patch Changes

- [#6440](https://github.com/tinacms/tinacms/pull/6440) [`c2517c2`](https://github.com/tinacms/tinacms/commit/c2517c295fb7b1d2b05923e5176be7f3131b4381) Thanks [@18-th](https://github.com/18-th)! - \* Add path traversal protection and tests for [GHSA-5hxf-c7j4-279c](https://github.com/tinacms/tinacms/security/advisories/GHSA-5hxf-c7j4-279c) path traversal vulnerability
  - Add path traversal protection and tests for [GHSA-2f24-mg4x-534q](https://github.com/tinacms/tinacms/security/advisories/GHSA-2f24-mg4x-534q) path traversal vulnerability
- Updated dependencies [[`c2517c2`](https://github.com/tinacms/tinacms/commit/c2517c295fb7b1d2b05923e5176be7f3131b4381), [`2738749`](https://github.com/tinacms/tinacms/commit/2738749bac08c02214fdf208f96bbcc4906ef442), [`dfb4ce8`](https://github.com/tinacms/tinacms/commit/dfb4ce8da7b82b638337109cc7859125e112a0a9)]:
  - @tinacms/graphql@2.1.3
  - tinacms@3.5.1
  - @tinacms/search@1.2.4
  - @tinacms/app@2.3.26

## 2.1.6

### Patch Changes

- [#6416](https://github.com/tinacms/tinacms/pull/6416) [`62d0e5b`](https://github.com/tinacms/tinacms/commit/62d0e5ba363399af3ea863acd2d6d0e000eea4c6) Thanks [@18-th](https://github.com/18-th)! - Adding tests to confirm that a [Security Advisory](https://github.com/tinacms/tinacms/security/advisories/GHSA-pc2q-jcxq-rjrr) was fixed

- [#6439](https://github.com/tinacms/tinacms/pull/6439) [`bde4e4f`](https://github.com/tinacms/tinacms/commit/bde4e4f622a50c31bc4235e417f3c389aa71667d) Thanks [@kulesy](https://github.com/kulesy)! - Improve error message when content directory is missing a `tina/` folder. When using `localContentPath`, the error now explains that the content directory needs a `tina/` folder for generated files and provides the exact `mkdir` command to fix it, instead of the misleading suggestion to use `--rootPath`.

- [#6419](https://github.com/tinacms/tinacms/pull/6419) [`bd9dabd`](https://github.com/tinacms/tinacms/commit/bd9dabdcca08bf9f9bcbd3cf090fed2266816624) Thanks [@18-th](https://github.com/18-th)! - Added tests to confirm that a [Security Advisory](https://github.com/tinacms/tinacms/security/advisories/GHSA-4qrm-9h4r-v2fx) was fixed

- Updated dependencies [[`39fa13a`](https://github.com/tinacms/tinacms/commit/39fa13aae6af31c0f0b505e841e28d8d5a3886b9), [`da837f7`](https://github.com/tinacms/tinacms/commit/da837f7b17f0540cd47025afd2c45140706d595d), [`f90d47b`](https://github.com/tinacms/tinacms/commit/f90d47b746b000e65324da430aacc8fd623f5065), [`6988450`](https://github.com/tinacms/tinacms/commit/6988450c7ae64c569e0340515f3105ee5eb305b7), [`c806e41`](https://github.com/tinacms/tinacms/commit/c806e41232e0204a13539d6236358cb58cbc7692), [`89aee8a`](https://github.com/tinacms/tinacms/commit/89aee8ae3d6867e5793e4df7ff9c700dfd8a48c9)]:
  - @tinacms/graphql@2.1.2
  - tinacms@3.5.0
  - @tinacms/schema-tools@2.6.0
  - @tinacms/search@1.2.3
  - @tinacms/app@2.3.25
  - @tinacms/metrics@2.0.1

## 2.1.5

### Patch Changes

- [#6398](https://github.com/tinacms/tinacms/pull/6398) [`5345122`](https://github.com/tinacms/tinacms/commit/534512298874359c8ff312521f9857b00c379893) Thanks [@kulesy](https://github.com/kulesy)! - Preserve key order in tinaSchema config while handling search settings

## 2.1.4

### Patch Changes

- Updated dependencies [[`4eb9252`](https://github.com/tinacms/tinacms/commit/4eb92520249696007556b52f3c48333bdf8ebf4d)]:
  - @tinacms/schema-tools@2.5.0
  - @tinacms/graphql@2.1.1
  - @tinacms/search@1.2.2
  - tinacms@3.4.1
  - @tinacms/app@2.3.24

## 2.1.3

### Patch Changes

- Updated dependencies [[`155654c`](https://github.com/tinacms/tinacms/commit/155654ce515ab68a0483cd7e797e9df0a4157431), [`414dc87`](https://github.com/tinacms/tinacms/commit/414dc87ea0e63702d12ec7a3d3e9f4e5527eaa56)]:
  - tinacms@3.4.0
  - @tinacms/app@2.3.23

## 2.1.2

### Patch Changes

- Updated dependencies [[`1d4fb88`](https://github.com/tinacms/tinacms/commit/1d4fb88f5dded126cf3c3796e42d26ffb4b62a3a), [`cc9c8bd`](https://github.com/tinacms/tinacms/commit/cc9c8bd96545bd3be20a3d13c0f463e1f71391b2), [`6647240`](https://github.com/tinacms/tinacms/commit/6647240db6cfffcf1efb4fa9799e9c039b929389)]:
  - @tinacms/schema-tools@2.4.0
  - @tinacms/graphql@2.1.0
  - tinacms@3.3.2
  - @tinacms/search@1.2.1
  - @tinacms/app@2.3.22

## 2.1.1

### Patch Changes

- [#6346](https://github.com/tinacms/tinacms/pull/6346) [`3fa216c`](https://github.com/tinacms/tinacms/commit/3fa216c110af6417e6b835c49a275b08981e028b) Thanks [@JackDevAU](https://github.com/JackDevAU)! - Revert "✨ Visual element highlighting between iframe and form (#6211)"

- Updated dependencies [[`3fa216c`](https://github.com/tinacms/tinacms/commit/3fa216c110af6417e6b835c49a275b08981e028b), [`7352c96`](https://github.com/tinacms/tinacms/commit/7352c9660869d413a0f48d3fbb003d4c4c0e3d85)]:
  - tinacms@3.3.1
  - @tinacms/app@2.3.21

## 2.1.0

### Minor Changes

- [#6259](https://github.com/tinacms/tinacms/pull/6259) [`6c2c48a`](https://github.com/tinacms/tinacms/commit/6c2c48a9d869cb98e78fc656b986ecc244a5dafd) Thanks [@JackDevAU](https://github.com/JackDevAU)! - Added fuzzy search options + support. This is now set as the new default. Going forward this package will also be used on the TinaCloud side so we don't duplicate code. Search now uses the closest index instead of being exact.

### Patch Changes

- Updated dependencies [[`6c2c48a`](https://github.com/tinacms/tinacms/commit/6c2c48a9d869cb98e78fc656b986ecc244a5dafd)]:
  - @tinacms/search@1.2.0
  - @tinacms/schema-tools@2.3.0
  - tinacms@3.3.0
  - @tinacms/graphql@2.0.6
  - @tinacms/app@2.3.20

## 2.0.7

### Patch Changes

- Updated dependencies [[`a63401a`](https://github.com/tinacms/tinacms/commit/a63401a3dd8271258bc6bfb4cc22593c19e94c7d)]:
  - @tinacms/schema-tools@2.2.0
  - tinacms@3.2.0
  - @tinacms/graphql@2.0.5
  - @tinacms/search@1.1.9
  - @tinacms/app@2.3.19

## 2.0.6

### Patch Changes

- [#6211](https://github.com/tinacms/tinacms/pull/6211) [`790c860`](https://github.com/tinacms/tinacms/commit/790c860ae85c3bdcb7d3c07321ed4032ebbb7b49) Thanks [@Pat-Stuart](https://github.com/Pat-Stuart)! - ✨ Visual element highlighting between iframe and form

- Updated dependencies [[`d9ccf29`](https://github.com/tinacms/tinacms/commit/d9ccf29684e9889bcfee892b982c119e5bde2ef7), [`790c860`](https://github.com/tinacms/tinacms/commit/790c860ae85c3bdcb7d3c07321ed4032ebbb7b49), [`60814a3`](https://github.com/tinacms/tinacms/commit/60814a3b56f99843211ef144576109857ad6ba86), [`b0f55b5`](https://github.com/tinacms/tinacms/commit/b0f55b511426ebf772d9f06645804f2319f9f9a2)]:
  - @tinacms/graphql@2.0.4
  - tinacms@3.1.3
  - @tinacms/app@2.3.18
  - @tinacms/search@1.1.8

## 2.0.5

### Patch Changes

- Updated dependencies [[`8335218`](https://github.com/tinacms/tinacms/commit/833521832f91c98ff3cb48535eecb3824cb0f7bd)]:
  - tinacms@3.1.2
  - @tinacms/app@2.3.17

## 2.0.4

### Patch Changes

- Updated dependencies [[`fa7c27a`](https://github.com/tinacms/tinacms/commit/fa7c27abef968e3f3a3e7d564f282bc566087569), [`3a12a39`](https://github.com/tinacms/tinacms/commit/3a12a392d5a8eb9bba5a5be65d080f24afa08de3)]:
  - @tinacms/graphql@2.0.3
  - tinacms@3.1.1
  - @tinacms/search@1.1.7
  - @tinacms/app@2.3.16

## 2.0.3

### Patch Changes

- Updated dependencies [[`998975c`](https://github.com/tinacms/tinacms/commit/998975cc8e3c71489f3ed6cbf9ca0a5a7619c18b), [`a125472`](https://github.com/tinacms/tinacms/commit/a125472d3278c140cb416dba5cd1478fb5dfe320), [`3097535`](https://github.com/tinacms/tinacms/commit/3097535275e813db907a592ee96bd8481f0eacc5), [`9fb397d`](https://github.com/tinacms/tinacms/commit/9fb397da515468f72b01f5a7cf881187a9c33d6e)]:
  - tinacms@3.1.0
  - @tinacms/schema-tools@2.1.0
  - @tinacms/app@2.3.15
  - @tinacms/graphql@2.0.2
  - @tinacms/search@1.1.6

## 2.0.2

### Patch Changes

- [#6216](https://github.com/tinacms/tinacms/pull/6216) [`5c1e891`](https://github.com/tinacms/tinacms/commit/5c1e89181f595d392ad6cb56ca5fc0b6d9e60a23) Thanks [@JackDevAU](https://github.com/JackDevAU)! - - `@tinacms/graphql`: remove scmp dependency, replaced with modern code (now inbuilt)
  - `@tinacms/metrics`: remove isomorphic-fetch dependency, now relies on global fetch
  - `@tinacms/cli`: remove log4js dependency, replaced with custom logger implementation; update chalk to v5 (ESM-only)
  - `@tinacms/scripts`, `create-tina-app`: update chalk to v5 (ESM-only)
  - `next-tinacms-azure`: Buffer to Uint8Array conversion
  - `tinacms`: TypeScript style prop typing
- Updated dependencies [[`5c1e891`](https://github.com/tinacms/tinacms/commit/5c1e89181f595d392ad6cb56ca5fc0b6d9e60a23), [`f717193`](https://github.com/tinacms/tinacms/commit/f717193aa4a1d3205df42d120fd1f6192b5e41e5), [`ac59522`](https://github.com/tinacms/tinacms/commit/ac59522053c71c713057c4c2b6ce610617bce85e)]:
  - @tinacms/graphql@2.0.1
  - @tinacms/metrics@2.0.1
  - tinacms@3.0.2
  - @tinacms/search@1.1.5
  - @tinacms/schema-tools@2.0.0
  - @tinacms/app@2.3.14

## 2.0.1

### Patch Changes

- [#6212](https://github.com/tinacms/tinacms/pull/6212) [`4b25507`](https://github.com/tinacms/tinacms/commit/4b25507d26af1611525048877a0e442575d94712) Thanks [@Pat-Stuart](https://github.com/Pat-Stuart)! - Resolve bug in cli due to ESM switch-over

- Updated dependencies [[`50fa9f4`](https://github.com/tinacms/tinacms/commit/50fa9f4bf932a3dc45b88d245e35917efe8d3423), [`428ec7e`](https://github.com/tinacms/tinacms/commit/428ec7eca20603e2cb666d562fd4cc16dda4cbed), [`6946476`](https://github.com/tinacms/tinacms/commit/69464767d339a5df3c6c530ece94ef80049e534f), [`f99bbbc`](https://github.com/tinacms/tinacms/commit/f99bbbc221eead8d714b3791348d415dd8fcd063)]:
  - tinacms@3.0.1
  - @tinacms/app@2.3.13

## 2.0.0

### Major Changes

- [#5982](https://github.com/tinacms/tinacms/pull/5982) [`2e1535d`](https://github.com/tinacms/tinacms/commit/2e1535dd5495dc390902f2db6ef1f26afb072396) Thanks [@brookjeynes-ssw](https://github.com/brookjeynes-ssw)! - feat: migrate from commonjs to esm

### Patch Changes

- [#5982](https://github.com/tinacms/tinacms/pull/5982) [`2e1535d`](https://github.com/tinacms/tinacms/commit/2e1535dd5495dc390902f2db6ef1f26afb072396) Thanks [@brookjeynes-ssw](https://github.com/brookjeynes-ssw)! - fix: Adds in resolver for file path to handle windows

- Updated dependencies [[`2e1535d`](https://github.com/tinacms/tinacms/commit/2e1535dd5495dc390902f2db6ef1f26afb072396), [`ed6025e`](https://github.com/tinacms/tinacms/commit/ed6025ee87ebe051957fc93e987ba8de8b003995), [`3bf79e1`](https://github.com/tinacms/tinacms/commit/3bf79e19c005dca745a8ddd46546190741b322a5), [`bb1ad6a`](https://github.com/tinacms/tinacms/commit/bb1ad6a11d10976074453ed218b178935ec96fd3)]:
  - @tinacms/graphql@2.0.0
  - @tinacms/metrics@2.0.0
  - @tinacms/schema-tools@2.0.0
  - tinacms@3.0.0
  - @tinacms/search@1.1.4
  - @tinacms/app@2.3.12

## 1.12.6

### Patch Changes

- [#6187](https://github.com/tinacms/tinacms/pull/6187) [`a76fdb6`](https://github.com/tinacms/tinacms/commit/a76fdb639b94cfefa169ebbd184f55d62e4a8a76) Thanks [@18-th](https://github.com/18-th)! - Updated yup to v1 to remove transitive lodash dependency

- Updated dependencies [[`a76fdb6`](https://github.com/tinacms/tinacms/commit/a76fdb639b94cfefa169ebbd184f55d62e4a8a76), [`a736baf`](https://github.com/tinacms/tinacms/commit/a736bafe1b20bc1465f8e4a4c0c2281f40dcbf2f), [`dd2089d`](https://github.com/tinacms/tinacms/commit/dd2089dbde4a7b1a0116cce096f50a97fdca9d81)]:
  - tinacms@2.10.1
  - @tinacms/graphql@1.6.3
  - @tinacms/schema-tools@1.10.1
  - @tinacms/app@2.3.11
  - @tinacms/search@1.1.3

## 1.12.5

### Patch Changes

- [#6147](https://github.com/tinacms/tinacms/pull/6147) [`38920ce`](https://github.com/tinacms/tinacms/commit/38920ce29a9b63c54b04f39537f19beab62d2c86) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - Fix: ui.max not applying to primitive type list:true

- [#6145](https://github.com/tinacms/tinacms/pull/6145) [`d1bd1a1`](https://github.com/tinacms/tinacms/commit/d1bd1a1312fa910e237ec06608e7c11830c78346) Thanks [@18-th](https://github.com/18-th)! - Remove Lodash and replace usages with either native functions or es-toolkit equivalents
  Removed the following lodash usages:
  - debounce - was not used, removed the reference
  - camelcase - unused, removed the reference
  - upperfirst - unused, removed the reference
  - flatten - replaced by native .flat()
  - get - replaced with an existing implementation from the GraphQL package
  - cloneDeep - replaced with cloneDeep from es-toolkit
  - set - replaced with es-toolkit compat version. That implementation is identical to the one used by lodash
  - uniqBy - replace with es-toolkit version. That implementation is identical to the one used by lodash

- [#5822](https://github.com/tinacms/tinacms/pull/5822) [`4b824be`](https://github.com/tinacms/tinacms/commit/4b824be53572f9231753ebd3b5f14fd778fd73d6) Thanks [@copilot-swe-agent](https://github.com/apps/copilot-swe-agent)! - Migrate from react-beautiful-dnd to dnd-kit to fix deprecation error.

- Updated dependencies [[`f2577b9`](https://github.com/tinacms/tinacms/commit/f2577b911a97ecc1c3f53a98ae8218cc33bc9867), [`3ffa092`](https://github.com/tinacms/tinacms/commit/3ffa0929e4964f17d5ffa05e0d4cbbff5d9ef4d9), [`38920ce`](https://github.com/tinacms/tinacms/commit/38920ce29a9b63c54b04f39537f19beab62d2c86), [`d1bd1a1`](https://github.com/tinacms/tinacms/commit/d1bd1a1312fa910e237ec06608e7c11830c78346), [`67e1a3d`](https://github.com/tinacms/tinacms/commit/67e1a3d4c52e0acdab0a8dc53956e39f2e3075fa), [`9fb1402`](https://github.com/tinacms/tinacms/commit/9fb1402491f52d16e763c875ee550f7d879c83c8), [`3fa1098`](https://github.com/tinacms/tinacms/commit/3fa109849f552406dd0059041afe0bf09edadb25), [`ccab7a5`](https://github.com/tinacms/tinacms/commit/ccab7a5d0fd1f4167e8f72306e9d32e8750ed9bf), [`4b824be`](https://github.com/tinacms/tinacms/commit/4b824be53572f9231753ebd3b5f14fd778fd73d6), [`d9487bf`](https://github.com/tinacms/tinacms/commit/d9487bff276ba20a84b76944c5a7a333666f4984)]:
  - @tinacms/schema-tools@1.10.0
  - tinacms@2.10.0
  - @tinacms/graphql@1.6.2
  - @tinacms/app@2.3.10
  - @tinacms/search@1.1.2
  - @tinacms/metrics@1.1.0

## 1.12.4

### Patch Changes

- Updated dependencies [[`d900f4e`](https://github.com/tinacms/tinacms/commit/d900f4e6c6f0a86c94bba5f0925bbaa54eeb90db)]:
  - tinacms@2.9.5
  - @tinacms/app@2.3.9

## 1.12.3

### Patch Changes

- Updated dependencies [[`e1b6d05`](https://github.com/tinacms/tinacms/commit/e1b6d05c6b31c5c0928633064a065ddd331667ca), [`4ee0dd9`](https://github.com/tinacms/tinacms/commit/4ee0dd95913392b0da12dd5c9344909e5292e911), [`27e5ca9`](https://github.com/tinacms/tinacms/commit/27e5ca9b18a90f13f92425ebb2628b143d6a81be)]:
  - tinacms@2.9.4
  - @tinacms/app@2.3.8

## 1.12.2

### Patch Changes

- Updated dependencies [[`9e8bc37`](https://github.com/tinacms/tinacms/commit/9e8bc37402c8aa4d408c38e00d4402d596b0d896), [`0f265aa`](https://github.com/tinacms/tinacms/commit/0f265aadf918ae6f5b789e298fc2c406a6df0b16), [`32bd9b2`](https://github.com/tinacms/tinacms/commit/32bd9b21b54462be3e83b2d3e4b4237a48758bb1), [`ce1414c`](https://github.com/tinacms/tinacms/commit/ce1414ce1b82e6755a96c9c12949cd469b43e283)]:
  - tinacms@2.9.3
  - @tinacms/app@2.3.7

## 1.12.1

### Patch Changes

- [#6087](https://github.com/tinacms/tinacms/pull/6087) [`1286e87`](https://github.com/tinacms/tinacms/commit/1286e87323694dc819edc56360613dc654f3d3ca) Thanks [@kulesy](https://github.com/kulesy)! - feat: Enhance branch creation modal with improved UI/UX and dropdown button component

- [#6098](https://github.com/tinacms/tinacms/pull/6098) [`a2d983e`](https://github.com/tinacms/tinacms/commit/a2d983ed886f66db2c133e902eacaa8d07e88bdb) Thanks [@Pat-Stuart](https://github.com/Pat-Stuart)! - Change from blue accent coloring to orange

- Updated dependencies [[`1286e87`](https://github.com/tinacms/tinacms/commit/1286e87323694dc819edc56360613dc654f3d3ca), [`4416a28`](https://github.com/tinacms/tinacms/commit/4416a283ac1cfea5e9c4890cd71f2edf3b704344), [`6cba118`](https://github.com/tinacms/tinacms/commit/6cba118c90f7c7ab6356c0ef83fca18526e47f8d), [`572fb28`](https://github.com/tinacms/tinacms/commit/572fb28236b56db4ede5fe53b177b80323ae7284), [`f224124`](https://github.com/tinacms/tinacms/commit/f224124220811fb44749122d46eb7100af89ee77), [`a2d983e`](https://github.com/tinacms/tinacms/commit/a2d983ed886f66db2c133e902eacaa8d07e88bdb), [`bc35474`](https://github.com/tinacms/tinacms/commit/bc354740d0cb359c372ba287974e7e9db3c5119c)]:
  - tinacms@2.9.2
  - @tinacms/app@2.3.6

## 1.12.0

### Minor Changes

- [#6054](https://github.com/tinacms/tinacms/pull/6054) [`6727bcf`](https://github.com/tinacms/tinacms/commit/6727bcf95200e05e8388986de4546f1730a1be47) Thanks [@0xharkirat](https://github.com/0xharkirat)! - fix broken links, from `tina.io/docs/tina-cloud` to `tina.io/docs/tinacloud`

### Patch Changes

- [#6059](https://github.com/tinacms/tinacms/pull/6059) [`b23aa0c`](https://github.com/tinacms/tinacms/commit/b23aa0c5defc51b8f9fe00a59dd87e1d2f8b9f0b) Thanks [@kulesy](https://github.com/kulesy)! - docs: Update references from tina-cloud-starter to tina-nextjs-starter

- Updated dependencies [[`003e348`](https://github.com/tinacms/tinacms/commit/003e348472ddc08eee63d78190038097542b6311), [`5527e8a`](https://github.com/tinacms/tinacms/commit/5527e8ab5821c8613fcfd1b0b8bc6d93291a6d03), [`5ffd60e`](https://github.com/tinacms/tinacms/commit/5ffd60e7b07b19cde6fab36a911503276c83715f), [`b23aa0c`](https://github.com/tinacms/tinacms/commit/b23aa0c5defc51b8f9fe00a59dd87e1d2f8b9f0b), [`5d13c0d`](https://github.com/tinacms/tinacms/commit/5d13c0d023373692233c8be2127ae6e3d7d68b47)]:
  - tinacms@2.9.1
  - @tinacms/app@2.3.5

## 1.11.0

### Minor Changes

- [#5901](https://github.com/tinacms/tinacms/pull/5901) [`c4f0716`](https://github.com/tinacms/tinacms/commit/c4f0716f84cf06dd94e444b3d6d042057a21d5d7) Thanks [@ArkadiuszIrlik](https://github.com/ArkadiuszIrlik)! - 🐛 Fix - Fixes a bug where trailing slash in localContentPath would break database
  and search indexers, causing "Unable to find collection for file at (...)"
  error.

### Patch Changes

- Updated dependencies [[`0bbe080`](https://github.com/tinacms/tinacms/commit/0bbe0804e334238850a4f8f33be5cd123ff68ab3), [`98fbc94`](https://github.com/tinacms/tinacms/commit/98fbc941a07fbc52edafaeb43b49b5ea30ea4172), [`ced9076`](https://github.com/tinacms/tinacms/commit/ced9076d25d7177bd8d9ae3c6133d0560366511c)]:
  - tinacms@2.9.0
  - @tinacms/app@2.3.4

## 1.10.3

### Patch Changes

- Updated dependencies [[`ea917dd`](https://github.com/tinacms/tinacms/commit/ea917dd2840c955d462b66b58009d2a16da39377), [`b012b6c`](https://github.com/tinacms/tinacms/commit/b012b6c7fae2674c613fd4c54e1819a86c6d2c3e), [`39e5b05`](https://github.com/tinacms/tinacms/commit/39e5b0562af7bca1e2923fc94b7c8119e12a0133), [`55e018b`](https://github.com/tinacms/tinacms/commit/55e018b9826a540005bbadf8fd51e9bac456d531)]:
  - tinacms@2.8.3
  - @tinacms/app@2.3.3

## 1.10.2

### Patch Changes

- Updated dependencies [[`eaa6ed5`](https://github.com/tinacms/tinacms/commit/eaa6ed551c76349c5849cd1e19a8066ecbbe205c), [`60a15d5`](https://github.com/tinacms/tinacms/commit/60a15d533b85a0c3f9f483f6f0f0b6824616284b), [`2fb1c4e`](https://github.com/tinacms/tinacms/commit/2fb1c4e79d1cae5ab29c3f93b0867214e193f59c)]:
  - @tinacms/schema-tools@1.9.1
  - tinacms@2.8.2
  - @tinacms/graphql@1.6.1
  - @tinacms/search@1.1.1
  - @tinacms/app@2.3.2

## 1.10.1

### Patch Changes

- Updated dependencies [[`41359ed`](https://github.com/tinacms/tinacms/commit/41359edaf08def7a5e26969ec114155038c09752), [`b20a2c4`](https://github.com/tinacms/tinacms/commit/b20a2c4fd64fa2d06711850db63fb317302ee361), [`41359ed`](https://github.com/tinacms/tinacms/commit/41359edaf08def7a5e26969ec114155038c09752)]:
  - tinacms@2.8.1
  - @tinacms/app@2.3.1

## 1.10.0

### Minor Changes

- [#5744](https://github.com/tinacms/tinacms/pull/5744) [`98a61e2`](https://github.com/tinacms/tinacms/commit/98a61e2d263978a7096cc23ac7e94aa0039981be) Thanks [@Ben0189](https://github.com/Ben0189)! - Upgrade Plate editor to v48 beta, integrating latest features and improvements.

### Patch Changes

- Updated dependencies [[`98a61e2`](https://github.com/tinacms/tinacms/commit/98a61e2d263978a7096cc23ac7e94aa0039981be)]:
  - @tinacms/schema-tools@1.9.0
  - @tinacms/graphql@1.6.0
  - @tinacms/metrics@1.1.0
  - @tinacms/search@1.1.0
  - @tinacms/app@2.3.0
  - tinacms@2.8.0

## 1.9.10

### Patch Changes

- Updated dependencies [[`5269d65`](https://github.com/tinacms/tinacms/commit/5269d6578d361c55326f39375eaa175707342d51), [`3026a2b`](https://github.com/tinacms/tinacms/commit/3026a2b492113a53c036e43d5d85837cea4a6de3), [`28a94a6`](https://github.com/tinacms/tinacms/commit/28a94a602186f48b528b91236007839e5d02a9de)]:
  - tinacms@2.7.10
  - @tinacms/app@2.2.10

## 1.9.9

### Patch Changes

- Updated dependencies [[`2a3ed6c`](https://github.com/tinacms/tinacms/commit/2a3ed6c3ec3233fd90fd94f3dd3d0243aaad079a), [`bc47f93`](https://github.com/tinacms/tinacms/commit/bc47f938431c400714808613f633b05659a87be1), [`0e9de37`](https://github.com/tinacms/tinacms/commit/0e9de379dab2970206b9b60eb014808662f67287), [`468f0ee`](https://github.com/tinacms/tinacms/commit/468f0eefc0a15a9a9a23737d29ea9a5cb5c6aef6), [`e27c017`](https://github.com/tinacms/tinacms/commit/e27c0172005797af93b908152d51b2966c0cf059), [`b25c5f0`](https://github.com/tinacms/tinacms/commit/b25c5f0b0e1d3f37870b780230b41dbc56bef1ab), [`5040a6a`](https://github.com/tinacms/tinacms/commit/5040a6aa24e62166d942c47b61a3f18585caded6), [`dbef36f`](https://github.com/tinacms/tinacms/commit/dbef36f594b949024d5525184b6a9e1b9085b759), [`3ba6d78`](https://github.com/tinacms/tinacms/commit/3ba6d78f35f817d55bfc3d12b750e54b7e0d11f2)]:
  - tinacms@2.7.9
  - @tinacms/app@2.2.9
  - @tinacms/graphql@1.5.19
  - @tinacms/schema-tools@1.8.0
  - @tinacms/search@1.0.46

## 1.9.8

### Patch Changes

- [#5677](https://github.com/tinacms/tinacms/pull/5677) [`26e1fb0`](https://github.com/tinacms/tinacms/commit/26e1fb052162d90632fa72cc41e2e8cf863865aa) Thanks [@brookjeynes-ssw](https://github.com/brookjeynes-ssw)! - refactor: build script

- [#5693](https://github.com/tinacms/tinacms/pull/5693) [`d6f7570`](https://github.com/tinacms/tinacms/commit/d6f7570e4bcfcdf00703fd9288410b8d0b43651b) Thanks [@wicksipedia](https://github.com/wicksipedia)! - Build command - Now reports branch information in output
  Reports which branch is being used during a build.
  If that branch is a "bot" branch e.g. dependabot updating packages, the project's default branch will be reported as being used
  This also improves error handling in the build command
  Full error information is available with the `--verbose` flag and not outputted by default

- [#5679](https://github.com/tinacms/tinacms/pull/5679) [`d689189`](https://github.com/tinacms/tinacms/commit/d68918973d39aabbb9e5e4672a913771f8841734) Thanks [@brookjeynes-ssw](https://github.com/brookjeynes-ssw)! - feat: dedupe format types by moving them into schema-tools

- [#5690](https://github.com/tinacms/tinacms/pull/5690) [`f0adfbf`](https://github.com/tinacms/tinacms/commit/f0adfbfda3839823b75518914874c2142c0d47b4) Thanks [@JackDevAU](https://github.com/JackDevAU)! - Disable sourcemap generation (reduce HEAP consumption on build)

- Updated dependencies [[`5e36123`](https://github.com/tinacms/tinacms/commit/5e361239a372e21dda624d17b4ff274bab23ce90), [`856e07a`](https://github.com/tinacms/tinacms/commit/856e07a0b8d742ee78d5eba565623cf081a61534), [`4d9c8ab`](https://github.com/tinacms/tinacms/commit/4d9c8abf6badd1bcc833bda432ab22dace4925ae), [`d689189`](https://github.com/tinacms/tinacms/commit/d68918973d39aabbb9e5e4672a913771f8841734), [`7346dc9`](https://github.com/tinacms/tinacms/commit/7346dc996fd81ecb395b62f373976512e8224c21), [`4c2c724`](https://github.com/tinacms/tinacms/commit/4c2c7240fdc1d0f177cc71eddd006e73389fe7c8)]:
  - tinacms@2.7.8
  - @tinacms/graphql@1.5.18
  - @tinacms/schema-tools@1.7.4
  - @tinacms/app@2.2.8
  - @tinacms/metrics@1.0.9
  - @tinacms/search@1.0.45

## 1.9.7

### Patch Changes

- [#5607](https://github.com/tinacms/tinacms/pull/5607) [`1965236`](https://github.com/tinacms/tinacms/commit/19652363784e48b065ec1924a9cd9611c8e79cae) Thanks [@jeffsee55](https://github.com/jeffsee55)! - Specify react and react-dom as peer deps

- Updated dependencies [[`1965236`](https://github.com/tinacms/tinacms/commit/19652363784e48b065ec1924a9cd9611c8e79cae)]:
  - @tinacms/app@2.2.7
  - tinacms@2.7.7

## 1.9.6

### Patch Changes

- Updated dependencies [[`65cee5d`](https://github.com/tinacms/tinacms/commit/65cee5d6ae16c7320a4a14f0d9a82dc5f9103e34), [`450d5cd`](https://github.com/tinacms/tinacms/commit/450d5cda6b200c03de0a91fa58d48177531d44fe), [`515f2a4`](https://github.com/tinacms/tinacms/commit/515f2a427cb51b050af25910eeae5ca97ce04e92)]:
  - tinacms@2.7.6
  - @tinacms/graphql@1.5.17
  - @tinacms/app@2.2.6
  - @tinacms/search@1.0.44

## 1.9.5

### Patch Changes

- [#5602](https://github.com/tinacms/tinacms/pull/5602) [`ab43169`](https://github.com/tinacms/tinacms/commit/ab43169af5a95f31fa27bb0236623a031883a1fd) Thanks [@wicksipedia](https://github.com/wicksipedia)! - fix naming of TinaCloud

- Updated dependencies [[`921f235`](https://github.com/tinacms/tinacms/commit/921f2356e4615d532d02eefa7103fdb70f83b97a), [`ab43169`](https://github.com/tinacms/tinacms/commit/ab43169af5a95f31fa27bb0236623a031883a1fd), [`b551232`](https://github.com/tinacms/tinacms/commit/b5512326ad0ad9855bc75e2073a3ab2a8ec4c064), [`ea204c9`](https://github.com/tinacms/tinacms/commit/ea204c9045451f3ebea04f503e6158d2016613e4), [`fd664d8`](https://github.com/tinacms/tinacms/commit/fd664d8f4e83941ed1b1f234668ab6341a6178f8)]:
  - tinacms@2.7.5
  - @tinacms/schema-tools@1.7.3
  - @tinacms/graphql@1.5.16
  - @tinacms/app@2.2.5
  - @tinacms/search@1.0.43
  - @tinacms/metrics@1.0.9

## 1.9.3

### Patch Changes

- [#5555](https://github.com/tinacms/tinacms/pull/5555) [`f4d873b`](https://github.com/tinacms/tinacms/commit/f4d873b5442eba577aec51ff364d5bc73ee816a7) Thanks [@kldavis4](https://github.com/kldavis4)! - uriDecode file paths in dev media server to fix issue with non-ANSI characters breaking file operations

- [#5565](https://github.com/tinacms/tinacms/pull/5565) [`b4450e7`](https://github.com/tinacms/tinacms/commit/b4450e7ed610eec217429cd85900c5b7956b952f) Thanks [@JackDevAU](https://github.com/JackDevAU)! - Add a message to indicate that the user needs to install Hugo before running “yarn dev”

- Updated dependencies [[`991db1f`](https://github.com/tinacms/tinacms/commit/991db1f10c1f9cf9211d7e82bd56658cdcce24c7)]:
  - tinacms@2.7.3
  - @tinacms/app@2.2.3

## 1.9.2

### Patch Changes

- [#5515](https://github.com/tinacms/tinacms/pull/5515) [`98df118`](https://github.com/tinacms/tinacms/commit/98df11889d39af2ad7b4cde033fa26f8046a8852) Thanks [@kldavis4](https://github.com/kldavis4)! - Add `--no-server` option to generate tina-lock.json and exit without starting server

- Updated dependencies [[`619e601`](https://github.com/tinacms/tinacms/commit/619e6010d6f95d893e980952bef64f747808c956), [`22669e8`](https://github.com/tinacms/tinacms/commit/22669e8e226d14a73387407b3af134925ac356d6), [`602b4d0`](https://github.com/tinacms/tinacms/commit/602b4d07f94de4c10d5bb059a5edc49546a2031c)]:
  - tinacms@2.7.2
  - @tinacms/graphql@1.5.14
  - @tinacms/schema-tools@1.7.2
  - @tinacms/app@2.2.2
  - @tinacms/search@1.0.41
  - @tinacms/metrics@1.0.9

## 1.9.1

### Patch Changes

- Updated dependencies [[`74513b3`](https://github.com/tinacms/tinacms/commit/74513b357aa27165aa86f7b3218c697c663539e8), [`06c1716`](https://github.com/tinacms/tinacms/commit/06c17163b558a96275b0ef66c746b005a6f90d13)]:
  - tinacms@2.7.1
  - @tinacms/app@2.2.1

## 1.9.0

### Minor Changes

- [#5446](https://github.com/tinacms/tinacms/pull/5446) [`d79e661`](https://github.com/tinacms/tinacms/commit/d79e661d0c9eeb17ba929fcddd807179f9bd6040) Thanks [@ncn-ssw](https://github.com/ncn-ssw)! - ⚡ Performance - Improve stability when reindexing required

### Patch Changes

- [#5486](https://github.com/tinacms/tinacms/pull/5486) [`d7c5ec1`](https://github.com/tinacms/tinacms/commit/d7c5ec1b174419dcc6ddba3cfb3684dd469da571) Thanks [@JackDevAU](https://github.com/JackDevAU)! - Update dependencies across packages

- [#5488](https://github.com/tinacms/tinacms/pull/5488) [`7303f76`](https://github.com/tinacms/tinacms/commit/7303f76b36fb988ab2c6b4aa461b373a00f6a856) Thanks [@isaaclombardssw](https://github.com/isaaclombardssw)! - Updated the CLI initialisation routine text as per feedback, to improve clarity.

- Updated dependencies [[`3974aa7`](https://github.com/tinacms/tinacms/commit/3974aa759192713140733b99ee0254a1a056e124), [`7541614`](https://github.com/tinacms/tinacms/commit/7541614527a02268ea453b23ce84637f978dcf2d), [`d7c5ec1`](https://github.com/tinacms/tinacms/commit/d7c5ec1b174419dcc6ddba3cfb3684dd469da571), [`99bb59f`](https://github.com/tinacms/tinacms/commit/99bb59ff7b9f3cf27a1382b91826eb81831ecb95)]:
  - tinacms@2.7.0
  - @tinacms/graphql@1.5.13
  - @tinacms/app@2.2.0
  - @tinacms/metrics@1.0.9
  - @tinacms/schema-tools@1.7.1
  - @tinacms/search@1.0.40

## 1.8.4

### Patch Changes

- Updated dependencies [[`1d93305`](https://github.com/tinacms/tinacms/commit/1d93305e76c0dd0eee745a7770e01796b166a846)]:
  - @tinacms/graphql@1.5.12
  - @tinacms/search@1.0.39
  - tinacms@2.6.4
  - @tinacms/app@2.1.19

## 1.8.3

### Patch Changes

- Updated dependencies [[`05ba069`](https://github.com/tinacms/tinacms/commit/05ba0692a7e990fbb671177829562869d517e7c1), [`42daaf7`](https://github.com/tinacms/tinacms/commit/42daaf7af125da265d2c5998168e9c7345dc0a59), [`bc986dd`](https://github.com/tinacms/tinacms/commit/bc986dd48f9a7da264281b55926ec51ce1068bb7), [`3af2354`](https://github.com/tinacms/tinacms/commit/3af23542b984c10e138d0cf10a165d50b99bb0e9)]:
  - tinacms@2.6.3
  - @tinacms/app@2.1.18

## 1.8.2

### Patch Changes

- Updated dependencies [[`47cfaf6`](https://github.com/tinacms/tinacms/commit/47cfaf63cee139309458fccc49670e3b5cbf430c)]:
  - @tinacms/graphql@1.5.11
  - @tinacms/search@1.0.38
  - tinacms@2.6.2
  - @tinacms/app@2.1.17

## 1.8.1

### Patch Changes

- [#5442](https://github.com/tinacms/tinacms/pull/5442) [`fd83453`](https://github.com/tinacms/tinacms/commit/fd834536f24fc44de24b40f8f06879c519192c7e) Thanks [@ncn-ssw](https://github.com/ncn-ssw)! - 🐛 Bug - Prevents lookup file disappearing during initial indexing

- Updated dependencies [[`61c45f4`](https://github.com/tinacms/tinacms/commit/61c45f49a2abe82336b661dedbbe2a15d0f3da05)]:
  - tinacms@2.6.1
  - @tinacms/app@2.1.16

## 1.8.0

### Minor Changes

- [#5366](https://github.com/tinacms/tinacms/pull/5366) [`0f42cf1`](https://github.com/tinacms/tinacms/commit/0f42cf184a19e7e42d374285cf758a34bcc229b3) Thanks [@Ben0189](https://github.com/Ben0189)! - Added support for alias imports in `tina/config.ts`

### Patch Changes

- Updated dependencies [[`7994046`](https://github.com/tinacms/tinacms/commit/79940467f97355651d86daace044717179a47734), [`9931d5a`](https://github.com/tinacms/tinacms/commit/9931d5a0d7e5e9e5165170047cf5653041bddd7a), [`4aadf3e`](https://github.com/tinacms/tinacms/commit/4aadf3ee0b5e7ba6614baee9507a3b51abc92053), [`8d24f89`](https://github.com/tinacms/tinacms/commit/8d24f899838b9d5384782f699febd26be65902fd), [`92b683b`](https://github.com/tinacms/tinacms/commit/92b683bd3d73b47271eee5b8ff648ed4dcde51e3), [`877699d`](https://github.com/tinacms/tinacms/commit/877699d08b3e2c2470742a3acf25d02a95e440b3)]:
  - @tinacms/graphql@1.5.10
  - tinacms@2.6.0
  - @tinacms/schema-tools@1.7.0
  - @tinacms/search@1.0.37
  - @tinacms/app@2.1.15

## 1.7.0

### Minor Changes

- [#5357](https://github.com/tinacms/tinacms/pull/5357) [`0ed5b0f`](https://github.com/tinacms/tinacms/commit/0ed5b0f5c24140befb425526b3d31c79b9071df4) Thanks [@brookjeynes-ssw](https://github.com/brookjeynes-ssw)! - Adds the patch version into the graphql errors when building a project.

### Patch Changes

- [#5354](https://github.com/tinacms/tinacms/pull/5354) [`4daaaf7`](https://github.com/tinacms/tinacms/commit/4daaaf72cb93f30988a78a88b28a0d80f4f96d5b) Thanks [@brookjeynes-ssw](https://github.com/brookjeynes-ssw)! - chore: added additional logging to graphql diff errors to display reason and a possible faq if a relevant one is found.

- Updated dependencies [[`b54b303`](https://github.com/tinacms/tinacms/commit/b54b303a8290528230dc83d8fb1b7535df7199f6), [`c45ac5d`](https://github.com/tinacms/tinacms/commit/c45ac5d9c7219593cde63e0cc6fbf945480884f7), [`0345852`](https://github.com/tinacms/tinacms/commit/0345852e3a7568b61a1417cd037715ab0d0dca01)]:
  - tinacms@2.5.2
  - @tinacms/schema-tools@1.6.9
  - @tinacms/app@2.1.14
  - @tinacms/graphql@1.5.9
  - @tinacms/search@1.0.36

## 1.6.13

### Patch Changes

- [#5350](https://github.com/tinacms/tinacms/pull/5350) [`7339bd1`](https://github.com/tinacms/tinacms/commit/7339bd1e1b020085048fef4880b0ce0771698dbb) Thanks [@kldavis4](https://github.com/kldavis4)! - Add detailed logging of version and indexing information on schema errors

- Updated dependencies [[`bbfd415`](https://github.com/tinacms/tinacms/commit/bbfd415762a8b2c62b7653b497b94d67aaa8501a), [`83a25cf`](https://github.com/tinacms/tinacms/commit/83a25cf61b736e1867d37bee37f7514d349e4427)]:
  - tinacms@2.5.1
  - @tinacms/app@2.1.13

## 1.6.12

### Patch Changes

- [#5276](https://github.com/tinacms/tinacms/pull/5276) [`f90ef4d`](https://github.com/tinacms/tinacms/commit/f90ef4d92ae7b21c8c610d14af9510354a3969c6) Thanks [@Ben0189](https://github.com/Ben0189)! - Updates minor and patch dependencies

- [#5248](https://github.com/tinacms/tinacms/pull/5248) [`97d38ab`](https://github.com/tinacms/tinacms/commit/97d38abd3db198d3b8bff70d5fe481d8215b4e06) Thanks [@kldavis4](https://github.com/kldavis4)! - Adds additional validation of the local tina schema and the remote version to prevent inconsistent behavior when changes are not committed to the remote GitHub repository. Related issue: https://github.com/tinacms/tinacms/issues/5221

- Updated dependencies [[`f90ef4d`](https://github.com/tinacms/tinacms/commit/f90ef4d92ae7b21c8c610d14af9510354a3969c6), [`ac2003f`](https://github.com/tinacms/tinacms/commit/ac2003f87381de36c417d69fdb59485dc96f334a), [`03bb823`](https://github.com/tinacms/tinacms/commit/03bb8237df87dab9da503818b839d44209263a48), [`60fb710`](https://github.com/tinacms/tinacms/commit/60fb710addd539860eb7ba39196e02f3bb5f08c1), [`f3aa146`](https://github.com/tinacms/tinacms/commit/f3aa1465423101520bd05939249228c8d8b2a0df)]:
  - @tinacms/app@2.1.12
  - @tinacms/graphql@1.5.8
  - @tinacms/metrics@1.0.8
  - @tinacms/schema-tools@1.6.8
  - @tinacms/search@1.0.35
  - tinacms@2.5.0

## 1.6.11

### Patch Changes

- [#5228](https://github.com/tinacms/tinacms/pull/5228) [`9bb408f`](https://github.com/tinacms/tinacms/commit/9bb408f1c45ecb1fd8e39faac652c4b342f74967) Thanks [@JackDevAU](https://github.com/JackDevAU)! - 🐛 fix r.join error when building pages

- [#5225](https://github.com/tinacms/tinacms/pull/5225) [`0daf0b6`](https://github.com/tinacms/tinacms/commit/0daf0b687b36614a1fdf904b1d5125e4c63e81a9) Thanks [@JackDevAU](https://github.com/JackDevAU)! - ⬆️ Addresses peer dependency issues and applies necessary updates

- Updated dependencies [[`9bb408f`](https://github.com/tinacms/tinacms/commit/9bb408f1c45ecb1fd8e39faac652c4b342f74967), [`bbf2f81`](https://github.com/tinacms/tinacms/commit/bbf2f81143eb400faf8aa4dff33b8a58fa5059c8), [`bc59a81`](https://github.com/tinacms/tinacms/commit/bc59a819e1e68e48de027c4fac72551ca109185d), [`0daf0b6`](https://github.com/tinacms/tinacms/commit/0daf0b687b36614a1fdf904b1d5125e4c63e81a9)]:
  - tinacms@2.4.0
  - @tinacms/graphql@1.5.7
  - @tinacms/schema-tools@1.6.7
  - @tinacms/app@2.1.11
  - @tinacms/search@1.0.34

## 1.6.10

### Patch Changes

- [#4825](https://github.com/tinacms/tinacms/pull/4825) [`ecea7ac`](https://github.com/tinacms/tinacms/commit/ecea7ac5e1c087954eaaf873df3a563ca08f3e47) Thanks [@JackDevAU](https://github.com/JackDevAU)! - ✨ Add Mermaid Support to Rich Text Field (Plate)
  🐛 Fix tooltip rendering behind TinaCMS app

- [#5004](https://github.com/tinacms/tinacms/pull/5004) [`74014ed`](https://github.com/tinacms/tinacms/commit/74014ed2df67e96e1a5fb2950e973528322671a3) Thanks [@Ben0189](https://github.com/Ben0189)! - Fix toolbar floating icon show up in different screen size

- Updated dependencies [[`c5dad82`](https://github.com/tinacms/tinacms/commit/c5dad82a3f1fc4f7686f1503a7894dfacffa8c36), [`ecea7ac`](https://github.com/tinacms/tinacms/commit/ecea7ac5e1c087954eaaf873df3a563ca08f3e47), [`eb519f2`](https://github.com/tinacms/tinacms/commit/eb519f27a4c0fe1b05c361db2c1fe2337e6c4e12), [`74014ed`](https://github.com/tinacms/tinacms/commit/74014ed2df67e96e1a5fb2950e973528322671a3), [`00f6525`](https://github.com/tinacms/tinacms/commit/00f6525871c7c6bd40091424337df72c7bfcf783)]:
  - tinacms@2.3.0
  - @tinacms/schema-tools@1.6.6
  - @tinacms/app@2.1.10
  - @tinacms/graphql@1.5.6
  - @tinacms/metrics@1.0.7
  - @tinacms/search@1.0.33

## 1.6.9

### Patch Changes

- Updated dependencies [[`31513bb`](https://github.com/tinacms/tinacms/commit/31513bb473cd1d349a3711ef7c5075cf9d03f121), [`3b2aba8`](https://github.com/tinacms/tinacms/commit/3b2aba80ac14a512592f67a04f9e1792667db9dd)]:
  - tinacms@2.2.9
  - @tinacms/schema-tools@1.6.5
  - @tinacms/app@2.1.9
  - @tinacms/graphql@1.5.5
  - @tinacms/search@1.0.32

## 1.6.8

### Patch Changes

- [#4843](https://github.com/tinacms/tinacms/pull/4843) [`4753c9b`](https://github.com/tinacms/tinacms/commit/4753c9b53854d19212229f985bc445b2794fad9a) Thanks [@JackDevAU](https://github.com/JackDevAU)! - ⬆️ Update Minor & Patch Dependencies Versions

- Updated dependencies [[`4753c9b`](https://github.com/tinacms/tinacms/commit/4753c9b53854d19212229f985bc445b2794fad9a)]:
  - tinacms@2.2.8
  - @tinacms/app@2.1.8
  - @tinacms/graphql@1.5.4
  - @tinacms/metrics@1.0.7
  - @tinacms/schema-tools@1.6.4
  - @tinacms/search@1.0.31

## 1.6.7

### Patch Changes

- Updated dependencies [[`113f4db`](https://github.com/tinacms/tinacms/commit/113f4db4b5d5b7d4b95d612eca56f815f41b4f8c), [`f0994c8`](https://github.com/tinacms/tinacms/commit/f0994c8f49122cd9d784bf47171715c529d2528f)]:
  - tinacms@2.2.7
  - @tinacms/app@2.1.7

## 1.6.6

### Patch Changes

- [#4803](https://github.com/tinacms/tinacms/pull/4803) [`a6a7735`](https://github.com/tinacms/tinacms/commit/a6a77351b97589c60de69445a9eb2ea57beb4343) Thanks [@kldavis4](https://github.com/kldavis4)! - Fix module not found `tinacms/dist/cache` error at runtime due to broken webpack bundling

- [#4804](https://github.com/tinacms/tinacms/pull/4804) [`d08053e`](https://github.com/tinacms/tinacms/commit/d08053e758b6910afa8ab8952a40984921cccbc4) Thanks [@dependabot](https://github.com/apps/dependabot)! - ⬆️ Updates Typescript to v5.5, @types/node to v22.x, next.js to latest version 14.x, and removes node-fetch

- Updated dependencies [[`b64b046`](https://github.com/tinacms/tinacms/commit/b64b046dc67ae948513057f855b156ce0cf250d8), [`6cd3596`](https://github.com/tinacms/tinacms/commit/6cd35967ab0d34851be44199bc9821b128fcfc75), [`96bdcb7`](https://github.com/tinacms/tinacms/commit/96bdcb79b30e96056c7b19614be260a6c3ef00da), [`a6a7735`](https://github.com/tinacms/tinacms/commit/a6a77351b97589c60de69445a9eb2ea57beb4343), [`d08053e`](https://github.com/tinacms/tinacms/commit/d08053e758b6910afa8ab8952a40984921cccbc4)]:
  - tinacms@2.2.6
  - @tinacms/schema-tools@1.6.3
  - @tinacms/app@2.1.6
  - @tinacms/graphql@1.5.3
  - @tinacms/metrics@1.0.6
  - @tinacms/search@1.0.30

## 1.6.5

### Patch Changes

- Updated dependencies [cf1530d]
- Updated dependencies [2762994]
- Updated dependencies [ba5f7a3]
  - tinacms@2.2.5
  - @tinacms/search@1.0.29
  - @tinacms/app@2.1.5

## 1.6.4

### Patch Changes

- a0ec2a5: Fix init bug causing invalid tina config
- e24fe0b: Fix cacheDir path generation on Windows to avoid unescaped characters breaking esbuild
- Updated dependencies [75cf194]
- Updated dependencies [198c280]
  - tinacms@2.2.4
  - @tinacms/app@2.1.4

## 1.6.3

### Patch Changes

- Updated dependencies [367faed]
  - tinacms@2.2.3
  - @tinacms/app@2.1.3

## 1.6.2

### Patch Changes

- acf8430: Add rollup option to ignore "MODULE_LEVEL_DIRECTIVE"
- 110f1ce: Fix tina-lock.json to not include search configuration, including search indexer token
- 27bfe84: CLI - Adds client caching and cli flag to disable: --no-client-build-cache
- Updated dependencies [6ccda6c]
- Updated dependencies [33eaa81]
- Updated dependencies [f088b97]
- Updated dependencies [f59d67b]
- Updated dependencies [daeeebf]
- Updated dependencies [27bfe84]
  - tinacms@2.2.2
  - @tinacms/schema-tools@1.6.2
  - @tinacms/graphql@1.5.2
  - @tinacms/app@2.1.2
  - @tinacms/search@1.0.28
  - @tinacms/metrics@1.0.5

## 1.6.1

### Patch Changes

- Updated dependencies [ae03e8e]
- Updated dependencies [4c9f221]
  - @tinacms/schema-tools@1.6.1
  - tinacms@2.2.1
  - @tinacms/graphql@1.5.1
  - @tinacms/search@1.0.27
  - @tinacms/app@2.1.1

## 1.6.0

### Minor Changes

- 324950a: Updates Plate Editor to latest version 36.
  - Upgrades all remaining packages `Typescript` to version `^5`
  - Adds Shadcn/ui styles/colours to our `tinatailwind` config (`packages/@tinacms/cli/src/next/vite/tailwind.ts`)
  - Replaces some `lodash` deps with either the specific function i.e. `lodash.set` or implements them in a utility file
  - Updates and removes old version of plate (`plate-headless`) for latest version `^36`
  - Starts removing and cleaning up some of the old Plate code.

### Patch Changes

- Updated dependencies [324950a]
- Updated dependencies [f378f11]
- Updated dependencies [ceb0c07]
  - @tinacms/schema-tools@1.6.0
  - @tinacms/graphql@1.5.0
  - @tinacms/app@2.1.0
  - tinacms@2.2.0
  - @tinacms/search@1.0.26
  - @tinacms/metrics@1.0.5

## 1.5.53

### Patch Changes

- d9b23fc: Improve reference field selector
- Updated dependencies [c6e9afb]
- Updated dependencies [d9b23fc]
- Updated dependencies [613e9c5]
- Updated dependencies [1c69338]
- Updated dependencies [a1a767d]
  - tinacms@2.1.1
  - @tinacms/app@2.0.3
  - @tinacms/graphql@1.4.40
  - @tinacms/search@1.0.25

## 1.5.52

### Patch Changes

- Updated dependencies [4128128]
  - @tinacms/app@2.0.2

## 1.5.51

### Patch Changes

- Updated dependencies [cb83dc2]
- Updated dependencies [1b3584c]
  - tinacms@2.1.0
  - @tinacms/schema-tools@1.5.0
  - @tinacms/app@2.0.1
  - @tinacms/graphql@1.4.39
  - @tinacms/search@1.0.24

## 1.5.50

### Patch Changes

- f567fc8: More React 18 upgrades and fixes
- e58b951: update vulnerable packages so npm audit does not complain
- 9076d09: update next js version from 12 to 14 in tinacms packages
- Updated dependencies [f567fc8]
- Updated dependencies [957fa26]
- Updated dependencies [e58b951]
- Updated dependencies [957fa26]
- Updated dependencies [9076d09]
  - @tinacms/app@2.0.0
  - @tinacms/graphql@1.4.38
  - @tinacms/schema-tools@1.4.19
  - tinacms@2.0.0
  - @tinacms/metrics@1.0.5
  - @tinacms/search@1.0.23

## 1.5.49

### Patch Changes

- Updated dependencies [2940594]
- Updated dependencies [82ab066]
  - @tinacms/app@1.2.45
  - @tinacms/metrics@1.0.4
  - tinacms@1.6.7

## 1.5.48

### Patch Changes

- Updated dependencies [a9b461c]
- Updated dependencies [3034430]
- Updated dependencies [171f5a5]
- Updated dependencies [fd216f3]
- Updated dependencies [d004af2]
- Updated dependencies [20f972a]
- Updated dependencies [2a36b65]
- Updated dependencies [f26b40d]
  - @tinacms/app@1.2.44
  - tinacms@1.6.6
  - @tinacms/schema-tools@1.4.18
  - @tinacms/graphql@1.4.37
  - @tinacms/search@1.0.22

## 1.5.47

### Patch Changes

- 0503072: update ts, remove rimraf, fix types
- 0ba0e59: Fix remix visual editing error
- dc632f3: cli - fix broken link to do with client variables not being configured properly. (Link to https://tina.io/docs/tina-cloud/overview/)
- 1104006: Update tailwind to v3.4.4 + fix media manager height overflow on mobile screens
- dffa355: Remove yarn for pnpm
- Updated dependencies [76c1a2e]
- Updated dependencies [04f0bf3]
- Updated dependencies [0503072]
- Updated dependencies [1104006]
- Updated dependencies [dffa355]
  - @tinacms/graphql@1.4.36
  - tinacms@1.6.5
  - @tinacms/metrics@1.0.3
  - @tinacms/schema-tools@1.4.17
  - @tinacms/search@1.0.21
  - @tinacms/app@1.2.43

## 1.5.46

### Patch Changes

- Updated dependencies [2e3393ef5]
  - @tinacms/schema-tools@1.4.16
  - @tinacms/graphql@1.4.35
  - tinacms@1.6.4
  - @tinacms/search@1.0.20
  - @tinacms/datalayer@1.2.35
  - @tinacms/app@1.2.42
  - @tinacms/metrics@1.0.2

## 1.5.45

### Patch Changes

- Updated dependencies [66f7e2074]
- Updated dependencies [b3ad50a62]
  - tinacms@1.6.3
  - @tinacms/app@1.2.41
  - @tinacms/graphql@1.4.34
  - @tinacms/datalayer@1.2.34
  - @tinacms/search@1.0.19

## 1.5.44

### Patch Changes

- Updated dependencies [141e78c04]
  - tinacms@1.6.2
  - @tinacms/app@1.2.40

## 1.5.43

### Patch Changes

- 216cfff0c: Add fetch options to generated client
- ee135ef03: Feat: add support for preview indexing and overriding upstream branch in separate content repo builds
- Updated dependencies [216cfff0c]
  - tinacms@1.6.1
  - @tinacms/app@1.2.39

## 1.5.42

### Patch Changes

- de271d65a: Update CLI build command to support separate content repo schema synchronization
- Updated dependencies [c8ceba4d8]
  - tinacms@1.6.0
  - @tinacms/app@1.2.38

## 1.5.41

### Patch Changes

- Updated dependencies [04704e3dc]
  - tinacms@1.5.30
  - @tinacms/app@1.2.37

## 1.5.40

### Patch Changes

- Updated dependencies [67e7a2d82]
  - @tinacms/graphql@1.4.33
  - @tinacms/datalayer@1.2.33
  - @tinacms/search@1.0.18
  - tinacms@1.5.29
  - @tinacms/app@1.2.36

## 1.5.39

### Patch Changes

- 0639228c9: Add mongodb to deps when using the mongo adapter

## 1.5.38

### Patch Changes

- Updated dependencies [1e5c94f05]
  - @tinacms/graphql@1.4.32
  - @tinacms/datalayer@1.2.32
  - @tinacms/search@1.0.17
  - tinacms@1.5.28
  - @tinacms/app@1.2.35

## 1.5.37

### Patch Changes

- Updated dependencies [4202c1028]
- Updated dependencies [7779cdbf6]
- Updated dependencies [64f8fa038]
- Updated dependencies [548fe6d96]
- Updated dependencies [031ce05c2]
- Updated dependencies [50b20f809]
  - tinacms@1.5.27
  - @tinacms/graphql@1.4.31
  - @tinacms/schema-tools@1.4.15
  - @tinacms/app@1.2.34
  - @tinacms/datalayer@1.2.31
  - @tinacms/search@1.0.16

## 1.5.36

### Patch Changes

- Updated dependencies [9e1a22a53]
  - tinacms@1.5.26
  - @tinacms/app@1.2.33

## 1.5.35

### Patch Changes

- Updated dependencies [476b9dfbe]
  - @tinacms/graphql@1.4.30
  - @tinacms/datalayer@1.2.30
  - @tinacms/search@1.0.15
  - tinacms@1.5.25
  - @tinacms/app@1.2.32

## 1.5.34

### Patch Changes

- 39ce3a5ac: Fix the name of the read only token in the init process

## 1.5.33

### Patch Changes

- a65ca13f2: ## TinaCMS Self hosted Updates

  ### Changes in the database file

  #### Deprecations and Additions
  - **Deprecated**: `onPut`, `onDelete`, and `level` arguments in `createDatabase`.
  - **Added**: `databaseAdapter` to replace `level`.
  - **Added**: `gitProvider` to substitute `onPut` and `onDelete`.
  - **New Package**: `tinacms-gitprovider-github`, exporting the `GitHubProvider` class.
  - **Interface Addition**: `gitProvider` added to `@tinacms/graphql`.
  - **Addition**: Generated database client.

  #### Updated `database.ts` Example

  ```typescript
  import { createDatabase, createLocalDatabase } from "@tinacms/datalayer";
  import { MongodbLevel } from "mongodb-level";
  import { GitHubProvider } from "tinacms-gitprovider-github";

  const isLocal = process.env.TINA_PUBLIC_IS_LOCAL === "true";

  export default isLocal
    ? createLocalDatabase()
    : createDatabase({
        gitProvider: new GitHubProvider({
          branch: process.env.GITHUB_BRANCH,
          owner: process.env.GITHUB_OWNER,
          repo: process.env.GITHUB_REPO,
          token: process.env.GITHUB_PERSONAL_ACCESS_TOKEN,
        }),
        databaseAdapter: new MongodbLevel<string, Record<string, any>>({
          collectionName: "tinacms",
          dbName: "tinacms",
          mongoUri: process.env.MONGODB_URI,
        }),
        namespace: process.env.GITHUB_BRANCH,
      });
  ```

  ### Migrating `database.ts`

  #### a. Replacing `onPut` and `onDelete` with `gitProvider`
  - **GitHubProvider Usage**: Replace `onPut` and `onDelete` with `gitProvider`, using the provided `GitHubProvider` for GitHub.

  ```typescript
  const gitProvider = new GitHubProvider({
    branch: process.env.GITHUB_BRANCH,
    owner: process.env.GITHUB_OWNER,
    repo: process.env.GITHUB_REPO,
    token: process.env.GITHUB_PERSONAL_ACCESS_TOKEN,
  });
  ```

  - **Custom Git Provider**: Implement the `GitProvider` interface for different git providers.

  If you are not using Github as your git provider, you can implement the `GitProvider` interface to use your own git provider.

  ```typescript
  class CustomGitProvider implements GitProvider
      async onPut(key: string, value: string)
          // ...

      async onDelete(key: string)
          // ...


  const gitProvider = new CustomGitProvider();
  ```

  #### b. Renaming `level` to `databaseAdapter`
  - **Renaming in Code**: Change `level` to `databaseAdapter` for clarity.

  ```diff
  createDatabase({
  -    level: new MongodbLevel<string, Record<string, any>>(...),
  +    databaseAdapter: new MongodbLevel<string, Record<string, any>>(...),
  })
  ```

  #### c. `createLocalDatabase` Function
  - **Usage**: Implement a local database with the `createLocalDatabase` function.

  ```typescript
  import { createLocalDatabase } from "@tinacms/datalayer";
  createLocalDatabase(port);
  ```

  #### d. Consolidated Example
  - **Updated `database.{ts,js}` File**:

  ```typescript
  import { createDatabase, createLocalDatabase, GitHubProvider } from '@tinacms/datalayer';
  import { MongodbLevel } from 'mongodb-level';
  const isLocal = process.env.TINA_PUBLIC_IS_LOCAL === 'true';
  export default isLocal
    ? createLocalDatabase()
    : createDatabase({
        gitProvider: new GitHubProvider(...),
        databaseAdapter: new MongodbLevel<string, Record<string, any>>(...),
      });
  ```

  ### Summary of Authentication Updates in Config

  #### a. AuthProvider and AbstractAuthProvider
  - **New**: `authProvider` in `defineConfig`.
  - **Class**: `AbstractAuthProvider` for extending new auth providers.
  - **Clerk Auth Provider**: New provider added.
  - **Renaming**: `admin.auth` to `admin.authHooks`.
  - **Deprecation**: `admin.auth`.

  #### b. Auth Provider in Internal Client and Config
  - **Transition**: From auth functions to `authProvider` class.

  #### c. Migration for Authentication
  - **Previous API**:

  ```javascript
  defineConfig({
    admin: {
      auth: {
        login() {},
        logout() {},
        //...
      },
    },
    //...
  });
  ```

  - **New API**:

  ```javascript
  import { AbstractAuthProvider } from "tinacms";
  class CustomAuthProvider extends AbstractAuthProvider {
    login() {}
    logout() {}
    //...
  }
  defineConfig({
    authProvider: new CustomAuthProvider(),
    //...
  });
  ```

  ### TinaCMS Self Hosted backend updates
  - **New:** TinaNodeBackend is exported from `@tinacms/datalayer`. This is used to host the TinaCMS backend in a single function.
  - **New:** `LocalBackendAuthProvider` is exported from `@tinacms/datalayer`. This is used to host the TinaCMS backend locally.

  - **New:** `AuthJsBackendAuthProvider` is exported from `tinacms-authjs`. This is used to host the TinaCMS backend with AuthJS.

  ### Migrating the TinaCMS backend

  Now, instead of hosting the in /tina/api/gql.ts file, the entire TinaCMS backend (including auth) will be hosted in a single backend function.

  `/api/tina/[...routes].{ts,js}`

  ```typescript
  import {
    TinaNodeBackend,
    LocalBackendAuthProvider,
  } from "@tinacms/datalayer";

  import { TinaAuthJSOptions, AuthJsBackendAuthProvider } from "tinacms-authjs";

  import databaseClient from "../../../tina/__generated__/databaseClient";

  const isLocal = process.env.TINA_PUBLIC_IS_LOCAL === "true";

  const handler = TinaNodeBackend({
    authProvider: isLocal
      ? LocalBackendAuthProvider()
      : AuthJsBackendAuthProvider({
          authOptions: TinaAuthJSOptions({
            databaseClient: databaseClient,
            secret: process.env.NEXTAUTH_SECRET,
          }),
        }),
    databaseClient,
  });

  export default (req, res) => {
    // Modify the request here if you need to
    return handler(req, res);
  };
  ```

  These changes are put in place to make self hosted TinaCMS easier to use and more flexible.

  Please [check out the docs](https://tina.io/docs/self-hosted/overview) for more information on self hosted TinaCMS.

- Updated dependencies [a65ca13f2]
  - @tinacms/schema-tools@1.4.14
  - @tinacms/datalayer@1.2.29
  - @tinacms/graphql@1.4.29
  - tinacms@1.5.24
  - @tinacms/search@1.0.14
  - @tinacms/metrics@1.0.2
  - @tinacms/app@1.2.31

## 1.5.32

### Patch Changes

- 7eb8dca1d: Log the output location of the SPA html file
- a937aabf0: Add support for build.basePath to be an environment variable
- Updated dependencies [131b4dc55]
- Updated dependencies [93bfc804a]
- Updated dependencies [1fc2c4a99]
- Updated dependencies [693cf5bd6]
- Updated dependencies [afd1c7c97]
- Updated dependencies [a937aabf0]
- Updated dependencies [8b8a6c96b]
- Updated dependencies [661239b2a]
- Updated dependencies [630ab9436]
  - tinacms@1.5.23
  - @tinacms/app@1.2.30
  - @tinacms/graphql@1.4.28
  - @tinacms/datalayer@1.2.28
  - @tinacms/search@1.0.13

## 1.5.31

### Patch Changes

- a58c5b12f: Update dev & build commands to log and exit on indexing errors
- Updated dependencies [b6fbab887]
- Updated dependencies [939147364]
- Updated dependencies [857414612]
- Updated dependencies [4ae43fdde]
- Updated dependencies [a58c5b12f]
- Updated dependencies [6861b5e01]
- Updated dependencies [aec44a7dc]
  - tinacms@1.5.22
  - @tinacms/search@1.0.12
  - @tinacms/graphql@1.4.27
  - @tinacms/schema-tools@1.4.13
  - @tinacms/app@1.2.29
  - @tinacms/datalayer@1.2.27

## 1.5.30

### Patch Changes

- cb9871921: fix: add tina-lock file to external content directories when localContentPath is set
- 0ec28c6ae: Update message to use defineSchema when frags is too large
- 3b214ec6b: Fixes issue when an existing database contains sha metadata for partial reindexing and the sha is missing from the repository
- Updated dependencies [177002715]
- Updated dependencies [c244d963a]
- Updated dependencies [e69a3ef81]
- Updated dependencies [c925786ef]
- Updated dependencies [841456237]
- Updated dependencies [3b214ec6b]
- Updated dependencies [9f01550dd]
- Updated dependencies [8bd85b15e]
  - tinacms@1.5.21
  - @tinacms/graphql@1.4.26
  - @tinacms/app@1.2.28
  - @tinacms/datalayer@1.2.26
  - @tinacms/search@1.0.11

## 1.5.29

### Patch Changes

- Updated dependencies [7e4de0b2a]
- Updated dependencies [099bf5646]
- Updated dependencies [1144af060]
- Updated dependencies [c92de7b1d]
  - @tinacms/schema-tools@1.4.12
  - tinacms@1.5.20
  - @tinacms/app@1.2.27
  - @tinacms/graphql@1.4.25
  - @tinacms/search@1.0.10
  - @tinacms/datalayer@1.2.25

## 1.5.28

### Patch Changes

- Updated dependencies [1563ce5b2]
- Updated dependencies [e83ba8855]
  - @tinacms/schema-tools@1.4.11
  - tinacms@1.5.19
  - @tinacms/graphql@1.4.24
  - @tinacms/search@1.0.9
  - @tinacms/app@1.2.26
  - @tinacms/datalayer@1.2.24

## 1.5.27

### Patch Changes

- 193d98dfa: Adds ability to specify branch name in the request for the autogenerated client
- ad22e0950: Consolidate tailwind usage
- 8db979b9f: Add support for "static" setting in Tina media, which preprocesses the available media files and disables uploads and deletions of media from the CMS.
- 121bd9fc4: Absorb @tinacms/toolkit into tinacms

  fix: Use clean page-sizes on media manager (to make pagination more obvious)

  Fix issue with uploading media in a folder with TinaCloud

- Updated dependencies [9c27087fb]
- Updated dependencies [65d0a701f]
- Updated dependencies [133e97d5b]
- Updated dependencies [f02b4368b]
- Updated dependencies [37cf8bd40]
- Updated dependencies [ad22e0950]
- Updated dependencies [8db979b9f]
- Updated dependencies [7991e097e]
- Updated dependencies [30c7eac58]
- Updated dependencies [121bd9fc4]
  - tinacms@1.5.18
  - @tinacms/schema-tools@1.4.10
  - @tinacms/app@1.2.25
  - @tinacms/graphql@1.4.23
  - @tinacms/search@1.0.8
  - @tinacms/datalayer@1.2.23
  - @tinacms/metrics@1.0.2

## 1.5.26

### Patch Changes

- Updated dependencies [0d8a19632]
- Updated dependencies [bc812441b]
  - @tinacms/graphql@1.4.22
  - @tinacms/schema-tools@1.4.9
  - @tinacms/datalayer@1.2.22
  - @tinacms/search@1.0.7
  - @tinacms/app@1.2.24
  - @tinacms/metrics@1.0.2

## 1.5.25

### Patch Changes

- 94f353822: Fix to log errors in spinner
- Updated dependencies [ad6a166a6]
- Updated dependencies [94f353822]
  - @tinacms/search@1.0.6
  - @tinacms/graphql@1.4.21
  - @tinacms/app@1.2.23
  - @tinacms/datalayer@1.2.21

## 1.5.24

### Patch Changes

- Updated dependencies [019920a35]
  - @tinacms/schema-tools@1.4.8
  - @tinacms/graphql@1.4.20
  - @tinacms/search@1.0.5
  - @tinacms/datalayer@1.2.20
  - @tinacms/app@1.2.22

## 1.5.23

### Patch Changes

- @tinacms/app@1.2.21

## 1.5.22

### Patch Changes

- 495108725: Add optional partialReindex flag to build command
- Updated dependencies [495108725]
  - @tinacms/graphql@1.4.19
  - @tinacms/app@1.2.20
  - @tinacms/datalayer@1.2.19
  - @tinacms/search@1.0.4

## 1.5.21

### Patch Changes

- ca1298975: Fix issue where external React depenedencies we're being dynamically required
  - @tinacms/app@1.2.19

## 1.5.20

### Patch Changes

- 62e4ce3f1: Fix the indexing status error message to suggest Reindex instead of Reset Repository cache
- fe13b4ed9: Fix search index tokenizer regex to not treat underscores as token separators
- 4d2c913f8: Ensure schema changes are picked up by the Vite dev server so we don't get schema mismatch errors during local dev
- 0bf700512: Change the way the Tina config file is built, so dependencies with Tailwind classes are picked up automatically
- cc9d065b8: Fix issue where react and react-dom werent provided by the CLI
- Updated dependencies [fe13b4ed9]
- Updated dependencies [e5e29ed58]
- Updated dependencies [812df6ace]
- Updated dependencies [1176d569a]
  - @tinacms/schema-tools@1.4.7
  - @tinacms/search@1.0.3
  - @tinacms/graphql@1.4.18
  - @tinacms/app@1.2.18
  - @tinacms/datalayer@1.2.18

## 1.5.19

### Patch Changes

- 1751f2fd3: Update tailwind.ts
- Updated dependencies [ee9acb5e5]
- Updated dependencies [a94e123b6]
  - @tinacms/search@1.0.2
  - @tinacms/schema-tools@1.4.6
  - @tinacms/graphql@1.4.17
  - @tinacms/app@1.2.17
  - @tinacms/datalayer@1.2.17

## 1.5.18

### Patch Changes

- c385b5615: Initial implementation of search functionality
- 1c78bafc2: Fix local search indexing to properly update the index on filesystem changes
- Updated dependencies [c385b5615]
- Updated dependencies [1c78bafc2]
  - @tinacms/schema-tools@1.4.5
  - @tinacms/graphql@1.4.16
  - @tinacms/search@1.0.1
  - @tinacms/datalayer@1.2.16
  - @tinacms/app@1.2.16

## 1.5.17

### Patch Changes

- e2e8bd01d: Fix issue where images with spaces in their names wouldn't upload properly
- e2e8bd01d: Show uncaught errors from the CLI

## 1.5.16

### Patch Changes

- @tinacms/app@1.2.15

## 1.5.15

### Patch Changes

- 9f4136c10: Index the content before a build when self hosting.
- a94bf721b: Catch condition where remote schema does not exist to avoid "Invalid or incomplete introspection error" being thrown during build checks
- Updated dependencies [a94bf721b]
- Updated dependencies [52b1762e2]
- Updated dependencies [16b0c8073]
  - @tinacms/graphql@1.4.15
  - @tinacms/app@1.2.14
  - @tinacms/datalayer@1.2.15

## 1.5.14

### Patch Changes

- Updated dependencies [e731ab0c5]
  - @tinacms/graphql@1.4.14
  - @tinacms/datalayer@1.2.14

## 1.5.13

### Patch Changes

- 5a6018916: Add support for "quick editing". By adding the `[data-tina-field]` attribute to your elements, editors can click to see the
  correct form and field focused in the sidebar.

  This work closely resembles the ["Active Feild Indicator"](https://tina-io-git-quick-edit-tinacms.vercel.app/docs/editing/active-field-indicator/) feature.
  Which will be phased in out place of this in the future. Note that the attribute name is different, `[data-tinafield]` is the value
  for the "Active Field Indicator" while `[data-tina-field]` is the new attribute.

  The `tinaField` helper function should now only be used with the `[data-tina-field]` attibute.

  Adds experimental support for Vercel previews, the `useVisualEditing` hook from `@tinacms/vercel-previews` can be used
  to activate edit mode and listen for Vercel edit events.

- Updated dependencies [ca74add40]
- Updated dependencies [0f5557d23]
- Updated dependencies [ff4c1e0f4]
- Updated dependencies [6fefa56b0]
- Updated dependencies [7f95c1ce5]
  - @tinacms/graphql@1.4.13
  - @tinacms/app@1.2.13
  - @tinacms/datalayer@1.2.13

## 1.5.12

### Patch Changes

- 31c160cdf: Placeholder view for when assets fail to load
- b2a38b56f: Add back local build option that allows the user to build their site with the filesystem.
- beb179279: Add support for sites deployed to sub-paths. To enabled, provide the sub-path at config.build.basePath:

  ```ts
    ...
    build: {
      outputFolder: 'admin',
      publicFolder: 'public',
      basePath: 'my-site', // site is served at my-domain.com/my-site
    },
    ...
  ```

- Updated dependencies [31c160cdf]
- Updated dependencies [beb179279]
  - @tinacms/app@1.2.12
  - @tinacms/schema-tools@1.4.4
  - @tinacms/graphql@1.4.12
  - @tinacms/datalayer@1.2.12

## 1.5.11

### Patch Changes

- 83b19fb8d: Update the bridge interface to remove properties that are no longer needed.
- Updated dependencies [83b19fb8d]
- Updated dependencies [1c7998b7e]
  - @tinacms/graphql@1.4.11
  - @tinacms/app@1.2.11
  - @tinacms/datalayer@1.2.11

## 1.5.10

### Patch Changes

- Updated dependencies [a402c8010]
  - @tinacms/graphql@1.4.10
  - @tinacms/datalayer@1.2.10
  - @tinacms/app@1.2.10

## 1.5.9

### Patch Changes

- Updated dependencies [89dcad9d9]
- Updated dependencies [a0eb72ce0]
  - @tinacms/graphql@1.4.9
  - @tinacms/app@1.2.9
  - @tinacms/datalayer@1.2.9

## 1.5.8

### Patch Changes

- 5cb73050e: fix issue where migration would error if a user selected no to migrating templates
- 012ed53bf: Fix regression where `build.host` was not passed correctly
- Updated dependencies [eba7e5e5e]
  - @tinacms/app@1.2.8

## 1.5.7

### Patch Changes

- eeedcfd30: Adds folder support in the admin. See [this PR](https://github.com/tinacms/tinacms/pull/3750) for more info and a demo.
- 1de2c09ff: skip some checks durring build if the user is using self hosted
- f11408108: Skip schema diff check when we have conflicting version of GraphQL
- 0b0255a50: Increase body parser limit
- Updated dependencies [f14f59a96]
- Updated dependencies [eeedcfd30]
- Updated dependencies [7d4be0e51]
  - @tinacms/schema-tools@1.4.3
  - @tinacms/graphql@1.4.8
  - @tinacms/app@1.2.7
  - @tinacms/datalayer@1.2.8

## 1.5.6

### Patch Changes

- 65d53d5b9: Handle frontmatter format in forestry migration
- e7e11c624: Fix issue with windows paths not getting converted in config-manager
- Updated dependencies [65d53d5b9]
- Updated dependencies [40d15644f]
- Updated dependencies [a6786cc73]
  - @tinacms/graphql@1.4.7
  - @tinacms/datalayer@1.2.7
  - @tinacms/app@1.2.6

## 1.5.5

### Patch Changes

- 75d5ed359: Add html tag back into rich-text response
- Updated dependencies [75d5ed359]
  - @tinacms/graphql@1.4.6
  - @tinacms/app@1.2.5
  - @tinacms/datalayer@1.2.6

## 1.5.4

### Patch Changes

- 9f9cc4799: better forestry template migration
- 8f3767410: better matching on forestry pages
- Updated dependencies [67c7a48b8]
  - @tinacms/graphql@1.4.5
  - @tinacms/app@1.2.4
  - @tinacms/datalayer@1.2.5

## 1.5.3

### Patch Changes

- Updated dependencies [ae3abe927]
  - @tinacms/graphql@1.4.4
  - @tinacms/datalayer@1.2.4

## 1.5.2

### Patch Changes

- 40d908a79: Update error messages in Forestry migration
- 02a555c39: Handle block aliases on forestry migration
- 9216a5bda: Allow svg imports
- Updated dependencies [40d908a79]
- Updated dependencies [02a555c39]
  - @tinacms/graphql@1.4.3
  - @tinacms/app@1.2.3
  - @tinacms/datalayer@1.2.3

## 1.5.1

### Patch Changes

- 691d2eb3f: Add support for the `tinacms codemod move-tina-folder` command. This command moves the Tina folder from `.tina` to `tina`, and creates a lock file, which allows the entire `tina/__generated__` folder to be gitignored.
- bb9f0047f: Add `skip.client = true` to the Tina config for Forestry migrations by default.
- a70204500: feat: Configurable template key on blocks
- Updated dependencies [af5c32eae]
- Updated dependencies [1f9f83718]
- Updated dependencies [a70204500]
  - @tinacms/graphql@1.4.2
  - @tinacms/schema-tools@1.4.2
  - @tinacms/app@1.2.2
  - @tinacms/datalayer@1.2.2

## 1.5.0

### Minor Changes

- bbae12b95: Changes Tailwind config to also search for class names within user's config and related custom components

### Patch Changes

- 5f0139437: Add option for specifying datalayer port
- 5fcef561d: - Pin vite version
  - Adds react plugin so that we no longer get a 404 on react /@react-refresh
  - Adds transform ts and tsx files in build as well as dev
- 8fc99059f: Fix main export field for @tinacms/app
- 9a8074889: Consolidate payload transform logic
- e37f64b7f: feat: Skip blocks import, since it has some issues
  feat: Handle image gallery import
  feat: Handle a nested forestry directory through --forestryPath arg
- c48326846: Move --skipSDK into config property: `client.skip = true`
- Updated dependencies [e9514656c]
- Updated dependencies [5fcef561d]
- Updated dependencies [8fc99059f]
- Updated dependencies [9a8074889]
- Updated dependencies [c48326846]
- Updated dependencies [13b809ff5]
  - @tinacms/graphql@1.4.1
  - @tinacms/app@1.2.1
  - @tinacms/schema-tools@1.4.1
  - @tinacms/datalayer@1.2.1

## 1.4.0

### Minor Changes

- 76c984bcc: Use new API endpoint in content api reqests
- 202cd714d: Internal updates to the CLI

### Patch Changes

- 74742cb1c: Add warnings for deprecated CLI commands
- 81a2d3125: Ensure tina directory is specified on Database with new Tina config folder
- 48011a9ab: Fix issue where process.platform wasn't defined for external package. Fix issue where jsx-dev-runtime wasn't provided as an ES module from Vite in dev mode
- 5809796cf: Adds match property to collection
- 54dd7aabb: Move branch check to a seperate check.
- a18474c3b: Fix console warning about prettier parser not being provided
- 3a1edd50d: Bundle the MDX package with its dependencies so we can avoid awkward import issues related to the remark ecosystem modules
- a37648c5c: Only stop dev process when config is invalid at the start of the command
- Updated dependencies [76c984bcc]
- Updated dependencies [5809796cf]
- Updated dependencies [e3b58c03e]
- Updated dependencies [54aac9017]
- Updated dependencies [0553035f5]
- Updated dependencies [202cd714d]
- Updated dependencies [3a1edd50d]
  - @tinacms/schema-tools@1.4.0
  - @tinacms/datalayer@1.2.0
  - @tinacms/graphql@1.4.0
  - @tinacms/app@1.2.0
  - @tinacms/metrics@1.0.2

## 1.3.3

### Patch Changes

- Updated dependencies [d1cf65999]
  - @tinacms/schema-tools@1.3.4
  - @tinacms/app@1.1.2
  - @tinacms/graphql@1.3.5
  - @tinacms/datalayer@1.1.6

## 1.3.2

### Patch Changes

- Updated dependencies [b095d06a9]
  - @tinacms/graphql@1.3.4
  - @tinacms/app@1.1.2
  - @tinacms/datalayer@1.1.5
  - @tinacms/metrics@1.0.2
  - @tinacms/schema-tools@1.3.3

## 1.3.1

### Patch Changes

- 591c6e95c: Wait for DB before checking schema.

## 1.3.0

### Minor Changes

- d9962edc2: rm previewSrc from images

### Patch Changes

- 2df7b56e4: feat: import invalid forestry field names
- Updated dependencies [0a5297800]
- Updated dependencies [9c277e179]
- Updated dependencies [7a3e86ba1]
- Updated dependencies [f831dcf4f]
- Updated dependencies [5427d03c6]
- Updated dependencies [353899de1]
- Updated dependencies [01b858e41]
  - @tinacms/graphql@1.3.3
  - @tinacms/schema-tools@1.3.3
  - @tinacms/app@1.1.2
  - @tinacms/datalayer@1.1.4
  - @tinacms/metrics@1.0.2

## 1.2.2

### Patch Changes

- c97ffc20d: Add schema checks to ensure the local and server schema are the same.
- Updated dependencies [aa0250979]
- Updated dependencies [892b4e39e]
- Updated dependencies [3b1fe23ef]
- Updated dependencies [c97ffc20d]
  - @tinacms/graphql@1.3.2
  - @tinacms/schema-tools@1.3.2
  - @tinacms/app@1.1.1
  - @tinacms/datalayer@1.1.3

## 1.2.1

### Patch Changes

- Updated dependencies [3bbb621cd]
  - @tinacms/graphql@1.3.1
  - @tinacms/datalayer@1.1.2

## 1.2.0

### Minor Changes

- 169147490: When markdown files fail to parse, fallback to the non-MDX parser

### Patch Changes

- Updated dependencies [a8457798a]
- Updated dependencies [94b8bb6e0]
- Updated dependencies [169147490]
- Updated dependencies [e15d82c2e]
- Updated dependencies [e732906b6]
  - @tinacms/graphql@1.3.0
  - @tinacms/app@1.1.0
  - @tinacms/schema-tools@1.3.1
  - @tinacms/datalayer@1.1.1

## 1.1.0

### Minor Changes

- efd56e769: Replace Store with AbstractLevel in Database. Update CLI to allow user to configure Database.

### Patch Changes

- efd56e769: Remove license headers
- Updated dependencies [efd56e769]
- Updated dependencies [efd56e769]
- Updated dependencies [50f86caed]
  - @tinacms/app@1.0.7
  - @tinacms/datalayer@1.1.0
  - @tinacms/graphql@1.2.0
  - @tinacms/metrics@1.0.2
  - @tinacms/schema-tools@1.3.0

## 1.0.9

### Patch Changes

- Updated dependencies [61f8c0e50]
  - @tinacms/app@1.0.6

## 1.0.8

### Patch Changes

- 55f7953eb: Small cli styling change on public assets in init
  - @tinacms/app@1.0.5

## 1.0.7

### Patch Changes

- 849dc0bb7: Adds more features to the forestry migration tool
- 23942cfcb: Add support for --rootPath argument in CLI commands
- e7c404bcf: Support remote path configuration for separate content repos

  Tina now supports serving content from a separate Git repo.

  ### Local development workflow

  To enable this during local development, point
  this config at the root of the content repo.

  > NOTE: Relative paths are fine to use here, but make sure it's relative to the `.tina/config` file

  ```ts
  localContentPath: process.env.REMOTE_ROOT_PATH; // eg. '../../my-content-repo'
  ```

  ### Production workflow

  For production, your config should use the `clientId`, `branch`, and `token` values that are associated with your _content repo_.

- 82b22d6f7: fix: don't try and show spinners in CI logs
- d6301e7fb: Use the db status endpoint to validate credentials so that slow indexing does not cause builds to fail during indexing
- Updated dependencies [84fe97ca7]
- Updated dependencies [c5a603c75]
- Updated dependencies [23942cfcb]
- Updated dependencies [e7c404bcf]
- Updated dependencies [e8776aa59]
- Updated dependencies [e938b9d91]
- Updated dependencies [b7b05d03f]
- Updated dependencies [4533d5d66]
- Updated dependencies [31dacc176]
  - @tinacms/schema-tools@1.2.1
  - @tinacms/app@1.0.5
  - @tinacms/datalayer@1.0.1
  - @tinacms/graphql@1.1.0

## 1.0.6

### Patch Changes

- Updated dependencies [7d41435df]
- Updated dependencies [3165f397d]
- Updated dependencies [b2952a298]
  - @tinacms/graphql@1.0.5
  - @tinacms/schema-tools@1.2.0
  - @tinacms/app@1.0.4
  - @tinacms/datalayer@1.0.0
  - @tinacms/metrics@1.0.1

## 1.0.5

### Patch Changes

- 4ebc44068: Add a migration tool for forestry users
- Updated dependencies [7554ea362]
- Updated dependencies [1a75e8c13]
- Updated dependencies [4ebc44068]
  - @tinacms/schema-tools@1.1.0
  - @tinacms/app@1.0.4
  - @tinacms/metrics@1.0.1
  - @tinacms/graphql@1.0.4

## 1.0.4

### Patch Changes

- e0f71d4bd: Update the error message to include context from the server
- Updated dependencies [66ed1452b]
- Updated dependencies [7495f032b]
- Updated dependencies [de37c9eff]
  - @tinacms/app@1.0.3
  - @tinacms/schema-tools@1.0.3
  - @tinacms/graphql@1.0.3

## 1.0.3

### Patch Changes

- Updated dependencies [f13878798]
- Updated dependencies [c62d2bad4]
  - @tinacms/app@1.0.2

## 1.0.2

### Patch Changes

- c91bc0fc9: Tweak CLI styling for create-tina-app, tinacms dev, and tinacms init
- Updated dependencies [38438bad6]
- Updated dependencies [c91bc0fc9]
- Updated dependencies [78b9668b1]
- Updated dependencies [0b2164645]
- Updated dependencies [7c1425a82]
- Updated dependencies [c1ac4bf10]
- Updated dependencies [9d4943a82]
  - @tinacms/app@1.0.1
  - @tinacms/schema-tools@1.0.2
  - @tinacms/graphql@1.0.2

## 1.0.1

### Patch Changes

- Updated dependencies [08e02ec21]
- Updated dependencies [94a5da311]
  - @tinacms/schema-tools@1.0.1
  - @tinacms/graphql@1.0.1
  - @tinacms/app@1.0.0

## 1.0.0

### Major Changes

- 958d10c82: Tina 1.0 Release

  Make sure you have updated to th "iframe" path: https://tina.io/blog/upgrading-to-iframe/

### Patch Changes

- Updated dependencies [958d10c82]
  - @tinacms/app@1.0.0
  - @tinacms/datalayer@1.0.0
  - @tinacms/graphql@1.0.0
  - @tinacms/metrics@1.0.0
  - @tinacms/schema-tools@1.0.0

## 0.62.3

### Patch Changes

- Updated dependencies [f4dcf3e27]
- Updated dependencies [a5d6722c7]
- Updated dependencies [231dcab2e]
  - @tinacms/app@0.0.28
  - @tinacms/schema-tools@0.2.2
  - @tinacms/graphql@0.63.20

## 0.62.2

### Patch Changes

- 41a0e946c: Don't compile client since we have all info needed to create client.
- Updated dependencies [d58401231]
- Updated dependencies [3370cefd8]
- Updated dependencies [6c93834a2]
- Updated dependencies [e720590e1]
  - @tinacms/app@0.0.27
  - @tinacms/schema-tools@0.2.1
  - @tinacms/graphql@0.63.19

## 0.62.1

### Patch Changes

- a4de4fa6e: Fix typo in !

## 0.62.0

### Minor Changes

- 0fb26ac91: Updated to use new init for iframe way of editing.

### Patch Changes

- 2a03abe66: Remove console.log
- 4b1e773ae: Fix issue caused by removing client and types file
- Updated dependencies [fd7e4f636]
- Updated dependencies [f7d3cf532]
- Updated dependencies [774abcf9c]
- Updated dependencies [245a65dfe]
  - @tinacms/app@0.0.26
  - @tinacms/schema-tools@0.2.0
  - @tinacms/graphql@0.63.18

## 0.61.27

### Patch Changes

- Updated dependencies [6d06e18a3]
  - @tinacms/app@0.0.25

## 0.61.26

### Patch Changes

- 194123d26: Update error message
- 97f0b6472: Add raw editor support for static mode. Use `~` for preview path.
- 660dc62fb: Show a deperecated notification for old schema file usage
  - @tinacms/app@0.0.24
  - @tinacms/graphql@0.63.17

## 0.61.25

### Patch Changes

- ec73f1ea6: Check config.ts/config.tsx additionally for usingTs
- Updated dependencies [15f7c18ef]
- Updated dependencies [c4f9607ce]
  - @tinacms/app@0.0.24
  - @tinacms/schema-tools@0.1.9
  - @tinacms/graphql@0.63.16

## 0.61.24

### Patch Changes

- 009fe3180: Reorganize @tinacms/app so that it runs a local install in the working directory to ensure consistent dependencies
- 03aa3e09e: Remove the use of ESM package, which allowed CJS scripts to run as ES modules. This was initially used for yarn pnp support but is no longer necessary.
- Updated dependencies [009fe3180]
- Updated dependencies [2f6a3596d]
  - @tinacms/app@0.0.23
  - @tinacms/datalayer@0.2.4
  - @tinacms/graphql@0.63.15
  - @tinacms/metrics@0.0.3
  - @tinacms/schema-tools@0.1.8

## 0.61.23

### Patch Changes

- 2422e505d: Removed styled-components as a dependency in tinacms.
  Removed deprecated react-toolbar in @tinacms/toolkit.
- Updated dependencies [2422e505d]
  - @tinacms/app@0.0.22
  - @tinacms/graphql@0.63.15
  - @tinacms/datalayer@0.2.4
  - @tinacms/metrics@0.0.3
  - @tinacms/schema-tools@0.1.8

## 0.61.22

### Patch Changes

- Updated dependencies [005e1d699]
- Updated dependencies [ce6c1ccfb]
  - @tinacms/schema-tools@0.1.8
  - @tinacms/graphql@0.63.14
  - @tinacms/app@0.0.21

## 0.61.21

### Patch Changes

- 97225d5f0: Exit tinacms init when there's an error with dependency install
- fce51ddd8: Remove extra space in tina init console.log
- Updated dependencies [b1a357f60]
  - @tinacms/schema-tools@0.1.7
  - @tinacms/app@0.0.20
  - @tinacms/graphql@0.63.13

## 0.61.20

### Patch Changes

- Updated dependencies [c6e3bd321]
  - @tinacms/schema-tools@0.1.6
  - @tinacms/app@0.0.19
  - @tinacms/graphql@0.63.12

## 0.61.19

### Patch Changes

- 802381abd: Fix an issue where npm init didn't get awaited during init
  - @tinacms/app@0.0.18

## 0.61.18

### Patch Changes

- Updated dependencies [183249b11]
- Updated dependencies [8060d0949]
  - @tinacms/schema-tools@0.1.5
  - @tinacms/app@0.0.17
  - @tinacms/graphql@0.63.11

## 0.61.17

### Patch Changes

- @tinacms/app@0.0.16

## 0.61.16

### Patch Changes

- a4a829734: Remove styled-components from static install
  - @tinacms/app@0.0.15

## 0.61.15

### Patch Changes

- @tinacms/app@0.0.14

## 0.61.14

### Patch Changes

- f581f263d: Add --static option for `tina init`
- c06b6a2f0: fix: Don't run subprocess if main process fails with occupied port
- 47f99085d: Do not require a schema file when a config is provided.
- 64c40e6fc: change hardcoded content api url to be dynamic
- 2444cf047: - Makes cli checks the error message clearer
  - Adds a "Spinner" to the messages to make it cleaner
  - Does a GQL request to check the clientID, token, branch are all valid.
- f3439ea35: Replace loading message and hide forms while loading.
- 48032e2ba: Use tinaio url config override in the client
- 4efe31214: Include error message in file failed upload model
- Updated dependencies [f581f263d]
- Updated dependencies [e5da05a8c]
- Updated dependencies [0513ae416]
- Updated dependencies [7ae1b0697]
- Updated dependencies [f3439ea35]
- Updated dependencies [48032e2ba]
- Updated dependencies [6e137ea85]
  - @tinacms/schema-tools@0.1.4
  - @tinacms/app@0.0.13
  - @tinacms/datalayer@0.2.4
  - @tinacms/graphql@0.63.10

## 0.61.13

### Patch Changes

- 9183157c4: This allows us to use a leaner `define` function for the standalone config. Right now we're balancing a lot on the `defineSchema/defineConfig` types and have a few overlapping things like `client`, which accepts both an optional object with `referenceDepth` config as well as the autogenerated http client.

  One thing it does that's a bit different is it uses the `apiUrl` from the client generation function and sends it through as a global constant to the Vite app, this avoids the need for the generated `client`.

- 4adf12619: Add support for experimental iframe mode
- Updated dependencies [9183157c4]
- Updated dependencies [4adf12619]
- Updated dependencies [f8b89379c]
  - @tinacms/app@0.0.12
  - @tinacms/schema-tools@0.1.3
  - @tinacms/graphql@0.63.9

## 0.61.12

### Patch Changes

- Updated dependencies [87369d34c]
  - @tinacms/graphql@0.63.8

## 0.61.11

### Patch Changes

- Updated dependencies [777b1e08a]
  - @tinacms/schema-tools@0.1.2
  - @tinacms/graphql@0.63.7
  - @tinacms/app@0.0.11

## 0.61.10

### Patch Changes

- 75b9a1b56: enhancement: Don't build client on tinacms audit
- 10cce31b7: fix: surface errors from type-gen
- 9e5da3103: Add router to default schema
- 098102a89: fix: exit with error with tina schema build fails
- Updated dependencies [75b9a1b56]
- Updated dependencies [59ff1bb10]
- Updated dependencies [232ae6d52]
- Updated dependencies [fd4d8c8ff]
- Updated dependencies [9e5da3103]
  - @tinacms/graphql@0.63.6
  - @tinacms/schema-tools@0.1.1
  - @tinacms/app@0.0.10

## 0.61.9

### Patch Changes

- 2b60a7bd8: Improve audit so that it doesn't throw errors during the file list process. Also adds support for `--verbose` argument during `audit`.
- Updated dependencies [2b60a7bd8]
  - @tinacms/graphql@0.63.5
  - @tinacms/app@0.0.9

## 0.61.8

### Patch Changes

- b1f141e66: Fixes an issue where JSX inside the tina schema would break compilation for users using a later version of esbuild.
  - @tinacms/app@0.0.8

## 0.61.7

### Patch Changes

- Updated dependencies [1fc0e339e]
  - @tinacms/datalayer@0.2.3
  - @tinacms/graphql@0.63.4

## 0.61.6

### Patch Changes

- Updated dependencies [b369d7238]
  - @tinacms/graphql@0.63.3
  - @tinacms/app@0.0.7

## 0.61.5

### Patch Changes

- @tinacms/graphql@0.63.2

## 0.61.4

### Patch Changes

- @tinacms/app@0.0.6
- @tinacms/datalayer@0.2.2
- @tinacms/graphql@0.63.1
- @tinacms/metrics@0.0.3
- @tinacms/schema-tools@0.1.0

## 0.61.3

### Patch Changes

- Updated dependencies [067c49efd]
- Updated dependencies [9ba09bd0c]
  - @tinacms/graphql@0.63.1
  - @tinacms/app@0.0.5

## 0.61.2

### Patch Changes

- 8183b638c: ## Adds a new "Static" build option.

  This new option will build tina into a static `index.html` file. This will allow someone to use tina without having react as a dependency.

  ### How to update
  1.  Add a `.tina/config.{js,ts,tsx,jsx}` with the default export of define config.

  ```ts
  // .tina/config.ts
  import schema from "./schema";

  export default defineConfig({
    schema: schema,
    //.. Everything from define config in `schema.ts`
    //.. Everything from `schema.config`
  });
  ```

  2. Add Build config

  ```
  .tina/config.ts

  export default defineConfig({
     build: {
       outputFolder: "admin",
       publicFolder: "public",
    },
    //... other config
  })
  ```

  3. Go to `http://localhost:3000/admin/index.html` and view the admin

- Updated dependencies [7b0dda55e]
- Updated dependencies [8183b638c]
  - @tinacms/graphql@0.63.0
  - @tinacms/schema-tools@0.1.0
  - @tinacms/app@0.0.4
  - @tinacms/datalayer@0.2.2
  - @tinacms/metrics@0.0.3

## 0.61.1

### Patch Changes

- 531347748: Update to use mkdirp to fix issue on windows
- Updated dependencies [028e10686]
- Updated dependencies [e27f5cce7]
  - @tinacms/graphql@0.62.1

## 0.61.0

### Minor Changes

- 870a32f18: This PR adds the new generated client, a new build command and introduces a new path of working with tina.

  # How to upgrade

  ## Updates to schema.ts

  Instead of passing an ApiURL, now the clientId, branch and read only token (NEW) will all be configured in the schema. The local url will be used if the --local flag is passed.

  This will require a change to the schema and the scripts.

  ```diff
  // .tina/schema.ts

  + import { client } from "./__generated__/client";

  // ...

  const schema = defineSchema({
  +    config: {
  +        branch: "main",
  +        clientId: "***",
  +        token: "***",
      },
      collections: [
          // ...
      ]
  })

  // ...
  - const branch = process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_REF
  - const clientId = 'YOUR-CLIENT-ID-HERE'
  - const apiURL =
  -   process.env.NODE_ENV == 'development'
  -     ? 'http://localhost:4001/graphql'
  -    : `https://content.tinajs.io/content/${clientId}/github/${branch}`
  export const tinaConfig = defineConfig({
  +  client,
  -  apiURl,
    schema,
    // ...
  })

  export default schema
  ```

  The token must be a wildcard token (`*`) and can be generated from the tina dashboard. [Read more hear](https://tina.io/docs/graphql/read-only-tokens/)

  ## Updates to scripts in package.json

  We now recommend separating the graphQL server into two separate processes (two separate terminals in development). The scripts should look like this:

  ```json
  {
    "scripts": {
      "dev": "tinacms build --local && next dev",
      "dev-server": "tinacms server:start",
      "build": "tinacms build && next build"
      // ... Other Scripts
    }
  }
  ```

  When developing, in the first terminal run `yarn dev-server` and then `yarn dev` in the second.

  The old `-c` subcommand can still be used. This will start the dev server and next dev process in the same terminal.

  ```json
  {
    "scripts": {
      "dev": "tinacms server:start \"tinacms build --local && next dev\"",
      "dev-server": "tinacms server:start",
      "build": "tinacms build && next build"
      // ... Other Scripts
    }
  }
  ```

  ## Updates to generated files

  We now recommend ignoring most of the generated files. This is because `client.ts` and `types.ts` will be generated in CI with `tinacms build`

  To remove them from your repository, run `git rm --cached .tina/__generated__/*` and then `yarn tinacms build` to update the generated files that need to stay.

### Patch Changes

- 98f82cef7: Updates the init command to use the new client
- ae06f4a96: Fixed audit cmd to use datalayer
- 4360ef284: Minor bug fixes with tina init command in the CLI
- 3ac1fb8e4: Generate types and client based on the file type of the schema
- cf7df9859: Throw an error message when the client is not setup properly in production
- f68b045b9: Example page accounts for apps that use the src dir
- 637793dc0: Always reset the generated folder
- 8dab8d4ce: fix bug where tina init would error because there is no generated folder
- Updated dependencies [870a32f18]
- Updated dependencies [dcbc57c86]
- Updated dependencies [ae06f4a96]
- Updated dependencies [660247b6b]
- Updated dependencies [a7dcb8d44]
  - @tinacms/graphql@0.62.0
  - @tinacms/schema-tools@0.0.9
  - @tinacms/datalayer@0.2.2

## 0.60.28

### Patch Changes

- Updated dependencies [0b5a8e6e7]
  - @tinacms/graphql@0.61.3

## 0.60.27

### Patch Changes

- 8e893a027: Fixed issue where having a src and pages dir would cause an issue
- Updated dependencies [cf0f531a1]
- Updated dependencies [b0dfc6205]
  - @tinacms/datalayer@0.2.1
  - @tinacms/schema-tools@0.0.8
  - @tinacms/graphql@0.61.2

## 0.60.26

### Patch Changes

- b5b0dfd66: chore: migrate from fs.rmdir -> fs.rm
- 7d87eb6b7: Add `loadCustomStore` to top schema config
- 7038745f6: Fixed issue where server would start before the generated file was made.
- Updated dependencies [b5b0dfd66]
- Updated dependencies [7d87eb6b7]
- Updated dependencies [67e291e56]
- Updated dependencies [ae23e9ad6]
  - @tinacms/graphql@0.61.1
  - @tinacms/schema-tools@0.0.7

## 0.60.25

### Patch Changes

- 0bc18072e: Fixed issue where too many saves at one time would cause server to crash

## 0.60.24

### Patch Changes

- 2ef5a1f33: Use media config from the schema in the local media server
- 2ef5a1f33: Uses new `schema.config` when resolving media/asset urls
- b348f8b6b: Experimental isomorphic git bridge implementation
- b46e9a481: Fixed issue where child process would start before parent
- fb73fb355: Renames syncFolder to a mediaRoot when configuring Repo-Based Media
- 7b77fe1b5: Add a default TinaMediaStore for repo-based media
- 3e4b3ea7e: media manage uses relieve dir paths
- 99a13024d: Enables paging for local media manager
- Updated dependencies [2ef5a1f33]
- Updated dependencies [2ef5a1f33]
- Updated dependencies [b348f8b6b]
- Updated dependencies [fb73fb355]
- Updated dependencies [4daf15b36]
  - @tinacms/graphql@0.61.0
  - @tinacms/datalayer@0.2.0
  - @tinacms/schema-tools@0.0.6
  - @tinacms/metrics@0.0.3

## 0.60.23

### Patch Changes

- Updated dependencies [3325cd226]
  - @tinacms/graphql@0.60.8

## 0.60.22

### Patch Changes

- b1a4290e6: Use media config from the schema in the local media server
- 1955b8842: Uses new `schema.config` when resolving media/asset urls
- Updated dependencies [f6cb634c2]
- Updated dependencies [b1a4290e6]
- Updated dependencies [1955b8842]
- Updated dependencies [8b81c3cf3]
  - @tinacms/graphql@0.60.7
  - @tinacms/schema-tools@0.0.5
  - @tinacms/datalayer@0.1.1
  - @tinacms/metrics@0.0.3

## 0.60.21

### Patch Changes

- Updated dependencies [e2aafcd93]
- Updated dependencies [a20fed8b7]
  - @tinacms/graphql@0.60.6

## 0.60.20

### Patch Changes

- f71f55ac3: Fixd issue where --dev caused a breaking change
- Updated dependencies [57f09bdd7]
  - @tinacms/graphql@0.60.5

## 0.60.19

### Patch Changes

- d103b27ad: Fix issue where new collections would not be added when CLI restarts
- e06dbb3ca: Adds `waitForDB` cmd to cli
- Updated dependencies [d103b27ad]
  - @tinacms/graphql@0.60.4

## 0.60.18

### Patch Changes

- 79d112d79: Update cli to accept tinaCloudMediaStore flag and add to metadata during schema compilation
- 91d6e6758: revert platform aware paths in schema introduced in https://github.com/tinacms/tinacms/commit/558cc4368cd2a4b6e87dfb82bbfbb6f569f8a6f8
- b1240328d: Adds local server routes for handling media
- 91d6e6758: Fix issues with experimentalData on windows related to path separator inconsistency and interference with the .tina/**generated** folder
- Updated dependencies [79d112d79]
- Updated dependencies [3f46c6706]
- Updated dependencies [db9168578]
- Updated dependencies [91d6e6758]
  - @tinacms/graphql@0.60.3

## 0.60.17

### Patch Changes

- 08cdb672a: Adds `useRelativeMedia` support to local graphql client
- 646cad8da: Adds support for using the generated client on the frontend
- f857616f6: Rename sdk to queries
- Updated dependencies [08cdb672a]
- Updated dependencies [fdbfe9a16]
- Updated dependencies [6e2ed31a2]
  - @tinacms/graphql@0.60.2
  - @tinacms/schema-tools@0.0.4

## 0.60.16

### Patch Changes

- 7372f90ca: Adds a new client that can be used on the backend and frontend.
- Updated dependencies [3b11ff6ad]
  - @tinacms/graphql@0.60.1

## 0.60.15

### Patch Changes

- ceb826916: Fix issue where \_app override from tina init was improperly formatted

## 0.60.14

### Patch Changes

- Updated dependencies [6a6f137ae]
  - @tinacms/graphql@0.60.0

## 0.60.13

### Patch Changes

- 9d28ea29e: hide some existing start:server logging behind --verbose flag. format some messages to make them easier to read

## 0.60.12

### Patch Changes

- ef450a53a: - Update tinacms CLI to support schemaFileType option (default 'ts') to allow user to specify the schema file type
  - Update telemetry module to optionally check NO_TELEMETRY environment variable for disabling telemetry
- 81b729c24: Update formatting of cli init outputs
- 558cc4368: Make schema init platform-aware and refactor database put requests
- Updated dependencies [4da32454b]
- Updated dependencies [921709a7e]
- Updated dependencies [ef450a53a]
- Updated dependencies [a2906d6fe]
- Updated dependencies [558cc4368]
- Updated dependencies [06666d39f]
- Updated dependencies [3e2d9e43a]
  - @tinacms/graphql@0.59.11
  - @tinacms/schema-tools@0.0.3
  - @tinacms/metrics@0.0.3
  - @tinacms/datalayer@0.1.1

## 0.60.11

### Patch Changes

- Updated dependencies [cf33bcec1]
  - @tinacms/graphql@0.59.10

## 0.60.10

### Patch Changes

- 6154d12b8: Check for appropriate versions of react and react-dom before initializing with tinacms init
- 8c23d69a2: Adds an MDX example when you run @tinacms/cli init
- abf25c673: The schema can now to used on the frontend (optional for now but will be the main path moving forward).

  ### How to migrate.

  If you gone though the `tinacms init` process there should be a file called `.tina/components/TinaProvider`. In that file you can import the schema from `schema.ts` and add it to the TinaCMS wrapper component.

  ```tsx
  import TinaCMS from "tinacms";
  import schema, { tinaConfig } from "../schema.ts";

  // Importing the TinaProvider directly into your page will cause Tina to be added to the production bundle.
  // Instead, import the tina/provider/index default export to have it dynamially imported in edit-moode
  /**
   *
   * @private Do not import this directly, please import the dynamic provider instead
   */
  const TinaProvider = ({ children }) => {
    return (
      <TinaCMS {...tinaConfig} schema={schema}>
        {children}
      </TinaCMS>
    );
  };

  export default TinaProvider;
  ```

- Updated dependencies [8b3be903f]
- Updated dependencies [82174ff50]
- Updated dependencies [a87e1e6fa]
- Updated dependencies [abf25c673]
- Updated dependencies [591640db0]
- Updated dependencies [e8b0de1f7]
- Updated dependencies [b01f2e382]
  - @tinacms/datalayer@0.1.0
  - @tinacms/graphql@0.59.9

## 0.60.9

### Patch Changes

- 048538625: fix: return cms on cmsCallback codegen (to fix broken typing)
- Updated dependencies [e7b27ba3b]
- Updated dependencies [11d55f441]
  - @tinacms/graphql@0.59.8

## 0.60.8

### Patch Changes

- 919f5cb6c: use standard next script names

## 0.60.7

### Patch Changes

- 9e436f145: Update CLI to use defineConfig
- 851e4be73: Update tina init to use the new way of laying out tina config
- cc99e4309: update admin file path to /pages/admin.js to support the hash router
  - @tinacms/datalayer@0.0.2
  - @tinacms/graphql@0.59.7
  - @tinacms/metrics@0.0.2

## 0.60.6

### Patch Changes

- 98622111d: Use [esbuild](https://esbuild.github.io/) to build the schema instead of typescript.

  This allows the user to
  - use non typescript files like JS, JSX, TS
  - Import from outside of the tina folder

  The downside
  - Now type errors will still pass (The schema will compile) and one will get an error at runtime instead of compile time

- Updated dependencies [c730fa1dd]
- Updated dependencies [cd0f6f022]
  - @tinacms/graphql@0.59.7

## 0.60.5

### Patch Changes

- 399fbf4fa: Fix an issue where builds weren't happening during CI, this is only an issue for the experimental data layer

## 0.60.4

### Patch Changes

- a05546eb4: Added basic open source telemetry

  See [this discussion](https://github.com/tinacms/tinacms/discussions/2451) for more information and how to opt out.

- Updated dependencies [8bf0ac832]
- Updated dependencies [a05546eb4]
  - @tinacms/metrics@0.0.2
  - @tinacms/datalayer@0.0.2
  - @tinacms/graphql@0.59.6

## 0.60.3

### Patch Changes

- 43b40cc8b: Implement useTina in CLI init
- b399c734c: Fixes support for collection.templates in graphql
- Updated dependencies [b399c734c]
  - @tinacms/datalayer@0.0.2
  - @tinacms/graphql@0.59.6

## 0.60.2

### Patch Changes

- d17de356a: Update CLI to use apiUrl
- a67b0c1d7: Dont reinstantiate bridge and store

## 0.60.1

### Patch Changes

- Updated dependencies [8ad8f03fd]
- Updated dependencies [04b7988d5]
- Updated dependencies [e3c41f69d]
- Updated dependencies [f5390e841]
- Updated dependencies [32082e0b3]
  - @tinacms/graphql@0.59.5
  - @tinacms/datalayer@0.0.1

## 0.60.0

### Minor Changes

- 35884152b: Adds and audit command that checks files for errors.

### Patch Changes

- 083aa8ec6: Rebuild database every save while in local mode
- Updated dependencies [b66aefde1]
- Updated dependencies [35884152b]
- Updated dependencies [4948beec6]
  - @tinacms/graphql@0.59.4

## 0.59.0

### Minor Changes

- 70da62fe8: deprecated the use of `getStaticPropsForTina`

### Patch Changes

- 80732bd97: Create a @tinacms/datalayer package which houses the logic for data management for the GraphQL API. This simplifies the @tinacms/graphql package and allows for a clearer separation.
- Updated dependencies [34cd3a44a]
- Updated dependencies [b006a5ab9]
- Updated dependencies [a324b9c37]
- Updated dependencies [80732bd97]
- Updated dependencies [0bec208e2]
- Updated dependencies [5c070a83f]
  - @tinacms/graphql@0.59.3
  - @tinacms/datalayer@0.0.1

## 0.58.5

### Patch Changes

- Updated dependencies [212685fc3]
  - @tinacms/graphql@0.59.2

## 0.58.4

### Patch Changes

- 118524507: Fixed typo in admin link
- Updated dependencies [f46c6f987]
  - @tinacms/graphql@0.59.1

## 0.58.3

### Patch Changes

- Updated dependencies [bd4e1f802]
- Updated dependencies [62bea7019]
  - @tinacms/graphql@0.59.0

## 0.58.2

### Patch Changes

- Updated dependencies [fffce3af8]
  - @tinacms/graphql@0.58.2

## 0.58.1

### Patch Changes

- Updated dependencies [4700d7ae4]
  - @tinacms/graphql@0.58.1

## 0.58.0

### Minor Changes

- fa7a0419f: Adds experimental support for a data layer between file-based content and the GraphQL API. This allows documents to be indexed so the CMS can behave more like a traditional CMS, with the ability enforce foreign reference constraints and filtering/pagination capabilities.
- 8c14f29ef: Updated cli to include a new option, `--noSDK`. When this flag is present it will not generate the SDK.

### Patch Changes

- 9c5f888a3: Modifies `tinacms init` for `TinaAdmin`-ready page
- Updated dependencies [eb5fbfac7]
- Updated dependencies [fa7a0419f]
- Updated dependencies [47d126029]
  - @tinacms/graphql@0.58.0

## 0.57.2

### Patch Changes

- edb2f4011: Trim path property on collections during compilation
- Updated dependencies [edb2f4011]
  - @tinacms/graphql@0.57.2

## 0.57.1

### Patch Changes

- 50710e1d0: Add no-check for Typescript-generated file
- c78d981e6: Reset entire **generated** folder on re-compile
- Updated dependencies [60729f60c]
  - @tinacms/graphql@0.57.1

## 0.57.0

### Minor Changes

- d1ed404ba: Add support for auto-generated SDK for type-safe data fetching

### Patch Changes

- 138ceb8c4: Clean up dependencies
- Updated dependencies [138ceb8c4]
- Updated dependencies [577d6a5ad]
- Updated dependencies [ed277e3bd]
- Updated dependencies [d1ed404ba]
  - @tinacms/graphql@0.57.0

## 0.56.5

### Patch Changes

- 33ebe7a41: updated cli generated files
- Updated dependencies [4b7795612]
  - @tinacms/graphql@0.56.1

## 0.56.4

### Patch Changes

- b99baebf1: Add rich-text editor based on mdx, bump React dependency requirement to 16.14
- Updated dependencies [891623c7c]
- Updated dependencies [b99baebf1]
  - @tinacms/graphql@0.56.0

## 0.56.3

### Patch Changes

- 7c389cb0f: Remove Forestry reference in CLI hint

## 0.56.2

### Patch Changes

- Updated dependencies [9ecb392ca]
  - @tinacms/graphql@0.55.2

## 0.56.1

### Patch Changes

- Updated dependencies [ff4446c8e]
- Updated dependencies [667c33e2a]
  - @tinacms/graphql@0.55.1

## 0.56.0

### Minor Changes

- f3bddeb4a: Added new warning messages for list UI that we do not support by default
- 455a44359: Add noWatch option to server:start command. When this option is used, the config is not regenerated on file changes.

### Patch Changes

- Updated dependencies [2908f8176]
- Updated dependencies [5d83643b2]
- Updated dependencies [f3bddeb4a]
  - @tinacms/graphql@0.55.0

## 0.55.2

### Patch Changes

- e6e727697: feat: add simpler err message
- 9b27192fe: Build packages with new scripting, which includes preliminary support for ES modules.
- Updated dependencies [9b27192fe]
  - @tinacms/graphql@0.54.3

## 0.55.1

### Patch Changes

- d94fec611: Improve exported types for defineSchema
- Updated dependencies [d94fec611]
  - @tinacms/graphql@0.54.2

## 0.55.0

### Minor Changes

- f4f652dae: Updated regex for CSS in tina init CLI

## 0.54.2

### Patch Changes

- Updated dependencies [4de977f63]
  - @tinacms/graphql@0.54.1

## 0.54.1

### Patch Changes

- Updated dependencies [7663e0f7f]
  - @tinacms/graphql@0.54.0

## 0.54.0

### Minor Changes

- 069c63b73: Tina init command now adds exit-admin path

### Patch Changes

- Updated dependencies [b4f5e973f]
  - @tinacms/graphql@0.53.0

## 0.53.3

### Patch Changes

- Updated dependencies [b4bbdda86]
  - @tinacms/graphql@0.52.2

## 0.53.2

### Patch Changes

- Updated dependencies [b05c91c6]
  - @tinacms/graphql@0.52.1

## 0.53.1

### Patch Changes

- 7d2307321: Fixed the new line character in the @tinacms/cli init command
- Updated dependencies [aa4507697]
  - @tinacms/graphql@0.52.0

## 0.53.0

### Minor Changes

- 35d6f5e7: Added better error handleing for childProcess

## 0.52.2

### Patch Changes

- Updated dependencies [589c7806]
  - @tinacms/graphql@0.51.1

## 0.52.1

### Patch Changes

- c66b7eef: added regex to add css files to generated file
- Updated dependencies [5a934f6b]
- Updated dependencies [271a72d7]
  - @tinacms/graphql@0.51.0

## 0.52.0

### Minor Changes

- d6dd2886: Added styles to generated files from CLI

### Patch Changes

- 853330c1: Fix issue where NEXT_PUBLIC_EDIT_BRANCH was actually NEXT_PUBLIC_EDIT_BRACH in generated file

## 0.51.1

### Patch Changes

- Updated dependencies [0970961f]
  - @tinacms/graphql@0.50.2

## 0.51.0

### Minor Changes

- 25e0be67: update generated files in CLI

## 0.50.1

### Patch Changes

- Updated dependencies [65b3e3a3]
  - @tinacms/graphql@0.50.1

## 0.50.0

### Minor Changes

- 7f3c8c1a: # 🔧 Changes coming to TinaCMS ⚙️

  👋 You may have noticed we've been hard at-work lately building out a more opinionated approach to TinaCMS. To that end, we've settled around a few key points we'd like to announce. To see the work in progress, check out the [main](https://github.com/tinacms/tinacms/tree/main) branch, which will become the primary branch soon.

  ## Consolidating @tinacms packages in to @tinacms/toolkit

  By nature, Tina relies heavily on React context, and the dependency mismatches from over-modularizing our toolkit has led to many bugs related to missing context. To fix this, we'll be consolidating nearly every package in the @tinacms scope to a single package called `@tinacms/toolkit`

  We'll also be rolling out esm support as it's now much easier to address build improvements

  ## A more focused tinacms package

  The `tinacms` package now comes baked-in with APIs for working with the TinaCMS GraphQL API. Because `@tinacms/toolkit` now encompasses everything you'd need to build your own CMS integration, we're repurposing the `tinacms` package to more accurately reflect the "batteries-included" approach.

  If you haven't been introduced, the GraphQL API is a Git-backed CMS which we'll be leaning into more in the future. With a generous free tier and direct syncing with Github its something we're really excited to push forward. Sign up for free here
  Note: tinacms still exports the same APIs, but we'll gradually start moving the backend-agnostic tools to @tinacms/toolkit.

  ## Consolidating the tina-graphql-gateway repo

  The tina-graphql-gateway repo will be absorbed into this one. If you've been working with our GraphQL APIs you'll need to follow our migration guide.

  ## Moving from Lerna to Yarn PNP

  We've had success with Yarn 2 and PNP in other monorepos, if you're a contributor you'll notice some updates to the DX, which should hopefully result in a smoother experience.

  ## FAQ

  ### What about other backends?

  The `@tinacms/toolkit` isn't going anywhere. And if you're using packages like `react-tinacms-strapi` or r`eact-tinacms-github` with success, that won't change much, they'll just be powered by `@tinacms/toolkit` under the hood.

  ### Do I need to do anything?

  We'll be bumping all packages to `0.50.0` to reflect the changes. If you're using @tincams scoped packages those won't receive the upgrade. Unscoped packages like `react-tinacms-editor` will be upgraded, and should be bumped to 0.50.0 as well.
  When we move to `1.0.0` we'll be pushing internal APIs to `@tinacms/toolkit`, so that's the long-term location of

  ### Will you continue to patch older versions?

  We'll continue to make security patches, however major bug fixes will likely not see any updates. Keep in mind that `@tinacms/toolkit` will continue to be developed.

### Patch Changes

- Updated dependencies [7f3c8c1a]
  - @tinacms/graphql@0.1.0

## 0.4.0

### Minor Changes

- 7351d92f: # Define schema changes

  We're going to be leaning on a more _primitive_ concept of how types are defined with Tina, and in doing so will be introducing some breaking changes to the way schemas are defined. Read the detailed [RFC discussion](https://github.com/tinacms/rfcs/pull/18) for more on this topic, specifically the [latter portions](https://github.com/tinacms/rfcs/pull/18#issuecomment-805400313) of the discussion.

  ## Collections now accept a `fields` _or_ `templates` property

  You can now provide `fields` instead of `templates` for your collection, doing so will result in a more straightforward schema definition:

  ```js
  {
    collections: [
      {
        name: "post",
        label: "Post",
        path: "content/posts",
        fields: [
          {
            name: "title",
            label: "Title",
            type: "string", // read on below to learn more about _type_ changes
          },
        ],
        // defining `fields` and `templates` would result in a compilation error
      },
    ];
  }
  ```

  **Why?**

  Previously, a collection could define multiple templates, the ambiguity introduced with this feature meant that your documents needed a `_template` field on them so we'd know which one they belonged to. It also mean having to disambiguate your queries in graphql:

  ```graphql
  getPostDocument(relativePage: $relativePath) {
    data {
      ...on Article_Doc_Data {
        title
      }
    }
  }
  ```

  Going forward, if you use `fields` on a collection, you can omit the `_template` key and simplify your query:

  ```graphql
  getPostDocument(relativePage: $relativePath) {
    data {
      title
    }
  }
  ```

  ## `type` changes

  Types will look a little bit different, and are meant to reflect the lowest form of the shape they can represent. Moving forward, the `ui` field will represent the UI portion of what you might expect. For a blog post "description" field, you'd define it like this:

  ```js
  {
    type: "string",
    label: "Description",
    name: "description",
  }
  ```

  By default `string` will use the `text` field, but you can change that by specifying the `component`:

  ```js
  {
    type: "string",
    label: "Description",
    name: "description",
    ui: {
      component: "textarea"
    }
  }
  ```

  For the most part, the UI properties are added to the field and adhere to the existing capabilities of Tina's core [field plugins](https://tina.io/docs/fields/). But there's nothing stopping you from providing your own components -- just be sure to register those with the CMS object on the frontend:

  ```js
  {
    type: "string",
    label: "Description",
    name: "description",
    ui: {
      component: "myMapField"
      someAdditionalMapConfig: 'some-value'
    }
  }
  ```

  [Register](https://tina.io/docs/fields/custom-fields/#registering-the-plugin) your `myMapField` with Tina:

  ```js
  cms.fields.add({
    name: "myMapField",
    Component: MapPicker,
  });
  ```

  ### One important gotcha

  Every property in the `defineSchema` API must be serlializable. Meaning functions will not work. For example, there's no way to define a `validate` or `parse` function at this level. However, you can either use the [formify](https://tina.io/docs/tina-cloud/client/#formify) API to get access to the Tina form, or provide your own logic by specifying a plugin of your choice:

  ```js
  {
    type: "string",
    label: "Description",
    name: "description",
    ui: {
      component: "myText"
    }
  }
  ```

  And then when you register the plugin, provide your custom logic here:

  ```js
  import { TextFieldPlugin } from "tinacms";

  // ...

  cms.fields.add({
    ...TextFieldPlugin, // spread existing text plugin
    name: "myText",
    validate: (value) => {
      someValidationLogic(value);
    },
  });
  ```

  **Why?**

  The reality is that under the hood this has made no difference to the backend, so we're removing it as a point of friction. Instead, `type` is the true definition of the field's _shape_, while `ui` can be used for customizing the look and behavior of the field's UI.

  ## Defensive coding in Tina

  When working with GraphQL, there are 2 reasons a property may not be present.
  1. The data is not a required property. That is to say, if I have a blog post document, and "category" is an optional field, we'll need to make sure we factor that into how we render our page:

  ```tsx
  const MyPage = (props) => {
    return (
      <>
        <h2>{props.getPostDocument.data.title}</h2>
        <MyCategoryComponent>
          {props.getPostDocument.data?.category}
        </MyCategoryComponent>
      </>
    );
  };
  ```

  2. The query did not ask for that field:

  ```graphql
  {
    getPostDocument {
      data {
        title
      }
    }
  }
  ```

  But with Tina, there's a 3rd scenario: the document may be in an invalid state. Meaning, we could mark the field as `required` _and_ query for the appropriate field, and _still_ not have the expected shape of data. Due to the contextual nature of Tina, it's very common to be in an intermediate state, where your data is incomplete simply because you're still working on it. Most APIs would throw an error when a document is in an invalid state. Or, more likely, you couldn't even request it.

  ## Undefined list fields will return `null`

  Previously an listable field which wasn't defined in the document was treated as an emptry array. So for example:

  ```md
  ---
  title: "Hello, World"
  categories:
    - sports
    - movies
  ---
  ```

  The responsee would be `categories: ['sports', 'movies']`. If you omit the items, but kept the empty array:

  ```md
  ---
  title: "Hello, World"
  categories: []
  ---
  ```

  The responsee would be `categories: []`. If you omit the field entirely:

  ```md
  ---
  title: "Hello, World"
  ---
  ```

  The response will be `categories: null`. Previously this would have been `[]`, which was incorrect.

  ## For a listable item which is `required: true` you _must_ provide a `ui.defaultItem` property

  ### Why?

  It's possible for Tina's editing capabilities to introduce an invalid state during edits to list items. Imagine the scenario where you are iterating through an array of objects, and each object has a categories array on it we'd like to render:

  ```tsx
  const MyPage = (props) => {
    return props.blocks.map((block) => {
      return (
        <>
          <h2>{block.categories.split(",")}</h2>
        </>
      );
    });
  };
  ```

  For a new item, `categories` will be null, so we'll get an error. This only happens when you're editing your page with Tina, so it's not a production-facing issue.

  ## Every `type` can be a list

  Previously, we had a `list` field, which allowed you to supply a `field` property. Instead, _every_ primitive type can be represented as a list:

  ```js
  {
    type: "string",
    label: "Categories",
    name: "categories",
    list: true
  }
  ```

  Additionally, enumerable lists and selects are inferred from the `options` property. The following example is represented by a `select` field:

  ```js
  {
    type: "string",
    label: "Categories",
    name: "categories",
    options: ["fitness", "movies", "music"]
  }
  ```

  While this, is a `checkbox` field

  ```js
  {
    type: "string",
    label: "Categories",
    name: "categories"
    list: true,
    options: ["fitness", "movies", "music"]
  }
  ```

  > Note we may introduce an `enum` type, but haven't discussed it thoroughly

  ## Introducing the `object` type

  Tina currently represents the concept of an _object_ in two ways: a `group` (and `group-list`), which is a uniform collection of fields; and `blocks`, which is a polymporphic collection. Moving forward, we'll be introducing a more comporehensive type, which envelopes the behavior of both `group` and `blocks`, and since _every_ field can be a `list`, this also makes `group-list` redundant.

  > Note: we've previously assumed that `blocks` usage would _always_ be as an array. We'll be keeping that assumption with the `blocks` type for compatibility, but `object` will allow for non-array polymorphic objects.

  ### Defining an `object` type

  An `object` type takes either a `fields` _or_ `templates` property (just like the `collections` definition). If you supply `fields`, you'll end up with what is essentially a `group` item. And if you say `list: true`, you'll have what used to be a `group-list` definition.

  Likewise, if you supply a `templates` field and `list: true`, you'll get the same API as `blocks`. However you can also say `list: false` (or omit it entirely), and you'll have a polymorphic object which is _not_ an array.

  This is identical to the current `blocks` definition:

  ```js
  {
    type: "object",
    label: "Page Sections",
    name: "pageSections",
    list: true,
    templates: [{
      label: "Hero",
      name: "hero",
      fields: [{
        label: "Title",
        name: "title",
        type: "string"
      }]
    }]
  }
  ```

  And here is one for `group`:

  ```js
  {
    type: "object",
    label: "Hero",
    name: "hero",
    fields: [{
      label: "Title",
      name: "title",
      type: "string"
    }]
  }
  ```

  ## `dataJSON` field

  You can now request `dataJSON` for the entire data object as a single query key. This is great for more tedius queries like theme files where including each item in the result is cumbersome.

  > Note there is no typescript help for this feature for now

  ```graphql
  getThemeDocument(relativePath: $relativePath) {
    dataJSON
  }
  ```

  ```json
  {
    "getThemeDocument": {
      "dataJSON": {
        "every": "field",
        "in": {
          "the": "document"
        },
        "is": "returned"
      }
    }
  }
  ```

  ## Lists queries will now adhere to the GraphQL connection spec

  [Read the spec](https://relay.dev/graphql/connections.htm)

  Previously, lists would return a simple array of items:

  ```graphql
  {
    getPostsList {
      id
    }
  }
  ```

  Which would result in:

  ```json
  {
    "data": {
      "getPostsList": [
        {
          "id": "content/posts/voteForPedro.md"
        }
      ]
    }
  }
  ```

  In the new API, you'll need to step through `edges` & `nodes`:

  ```graphql
  {
    getPostsList {
      edges {
        node {
          id
        }
      }
    }
  }
  ```

  ```json
  {
    "data": {
      "getPostsList": {
        "edges": [
          {
            "node": {
              "id": "content/posts/voteForPedro.md"
            }
          }
        ]
      }
    }
  }
  ```

  **Why?**

  The GraphQL connection spec opens up a more future-proof structure, allowing us to put more information in to the _connection_ itself like how many results have been returned, and how to request the next page of data.

  Read [a detailed explanation](https://graphql.org/learn/pagination/) of how the connection spec provides a richer set of capabilities.

  > Note: sorting and filtering is still not supported for list queries.

  ## `_body` is no longer included by default

  There is instead an `isBody` boolean which can be added to any `string` field

  **Why?**

  Since markdown files sort of have an implicit "body" to them, we were automatically populating a field which represented the body of your markdown file. This wasn't that useful, and kind of annoying. Instead, just attach `isBody` to the field which you want to represent your markdown "body":

  ```js
  {
    collections: [{
      name: "post",
      label: "Post",
      path: "content/posts",
      fields: [
        {
          name: "title",
          label: "Title",
          type: "string"
        }
        {
          name: "myBody",
          label: "My Body",
          type: "string",
          component: 'textarea',
          isBody: true
        }
      ]
    }]
  }
  ```

  This would result in a form field called `My Body` getting saved to the body of your markdown file (if you're using markdown):

  ```md
  ---
  title: Hello, World!
  ---

  This is the body of the file, it's edited through the "My Body" field in your form.
  ```

  ## References now point to more than one collection.

  Instead of a `collection` property, you must now define a `collections` field, which is an array:

  ```js
  {
    type: "reference",
    label: "Author",
    name: "author",
    collections: ["author"]
  }
  ```

  ```graphql
  {
    getPostDocument(relativePath: "hello.md") {
      data {
        title
        author {
          ...on Author_Document {
            name
          }
          ...on Post_Document {
            title
          }
        }
      }
    }
  ```

  ## Other breaking changes

  ### The `template` field on polymorphic objects (formerly _blocks_) is now `_template`

  **Old API:**

  ```md
  ---
  ---

  myBlocks:

  - template: hero
    title: Hello

  ---
  ```

  **New API:**

  ```md
  ---
  ---

  myBlocks:

  - \_template: hero
    title: Hello

  ---
  ```

  ### `data` `__typename` values have changed

  They now include the proper namespace to prevent naming collisions and no longer require `_Doc_Data` suffix. All generated `__typename` properties are going to be slightly different. We weren't fully namespacing fields so it wasn't possible to guarantee that no collisions would occur. The pain felt here will likely be most seen when querying and filtering through blocks. This ensures the stability of this type in the future

  ```graphql
  {
    getPageDocument(relativePath: "home.md") {
      data {
        title
        myBlocks {
          ...on Page_Hero_Data {  # previously this would have been Hero_Data
            # ...
          }
        }
      }
    }
  ```

- 33e27538: Init command now adds admin.tsx file to the users pages folder
- 8c8fc2ad: Init script now checks for file extention.

### Patch Changes

- 5cd5ce76: - Improve types for ui field
  - Marks system fields as required so the user has a guarantee that they'll be there
  - Return null for listable fields which are null or undefined
  - Handle null values for reference fields better
- Updated dependencies [fdb7724b]
- Updated dependencies [d42e2bcf]
- Updated dependencies [5cd5ce76]
- Updated dependencies [8c425440]
- Updated dependencies [7351d92f]
  - tina-graphql@0.2.0
  - tina-graphql-helpers@0.1.2

## 0.3.1

### Patch Changes

- ebe77b21: added iframe to tina init generate page

## 0.3.0

### Minor Changes

- fa3967b3: tina-gql init command now updates the users package.json with tina-dev scripts and adds a \_app.js files into the users project

## 0.2.60

### Patch Changes

- c21bda17: Allow single command arguments to be passed in the sub command for the server:start command
- Updated dependencies [348ef1e5]
  - tina-graphql@0.1.25

## 0.2.58

### Patch Changes

- Updated dependencies [b36de960]
  - tina-graphql@0.1.24

## 0.2.57

### Patch Changes

- Bump packages to reflect new changest capabilities
- Updated dependencies [undefined]
  - tina-graphql@0.1.23
  - tina-graphql-helpers@0.1.1

## 0.2.56

### Patch Changes

- Updated dependencies [undefined]
  - tina-graphql-helpers@0.1.0
  - tina-graphql@0.1.22

## 0.2.55

### Patch Changes

- Updated dependencies [undefined]
  - tina-graphql@0.1.21
