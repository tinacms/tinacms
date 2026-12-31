# tinacms

## 3.15.5

### Patch Changes

- [#8236](https://github.com/tinacms/tinacms/pull/8236) [`feb1a27`](https://github.com/tinacms/tinacms/commit/feb1a2794667ac41b71a4beafb795d99b94b6dce) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - The media manager no longer leaves extra file rows or tiles behind when you filter or search after an upload.

## 3.15.4

### Patch Changes

- [#8150](https://github.com/tinacms/tinacms/pull/8150) [`e188f34`](https://github.com/tinacms/tinacms/commit/e188f346563b87ff2ba3ebafbe95e16a7737d31b) Thanks [@harley-j](https://github.com/harley-j)! - The editor no longer keeps a refresh token that works on its own, or an access token, in localStorage when signed in to TinaCloud. The stored refresh token only works together with a signing key that stays in this browser and cannot be exported, so a copy of localStorage does not work anywhere else. It does not protect against script running on the editor page, which can still use the key while it runs there. Editing feels the same: after a reload the editor renews the session with one background request, without a redirect or a sign-in prompt. This takes effect once TinaCloud supports it; until then the editor behaves as before.

- [#8149](https://github.com/tinacms/tinacms/pull/8149) [`bd74b86`](https://github.com/tinacms/tinacms/commit/bd74b863d83dfa624aef6cea626e1a29de6ac725) Thanks [@harley-j](https://github.com/harley-j)! - Editors are no longer signed out when TinaCloud is briefly unavailable during a session refresh. The editor now sends one refresh request at a time instead of one for every waiting request, and keeps using a session that is still valid while TinaCloud is unavailable. The error shown at load now offers **Retry**, which checks the session again, alongside **Sign in again**. Signing out while a refresh is in flight now stays signed out. A custom auth provider can throw the new `SessionCheckUnavailableError` from `getUser` or `isAuthenticated` to get the same **Retry** when it cannot reach its own service.

- [#8105](https://github.com/tinacms/tinacms/pull/8105) [`5bace2f`](https://github.com/tinacms/tinacms/commit/5bace2fa7fe74cb9c1bb79006c2246247a8baed5) Thanks [@kulesy](https://github.com/kulesy)! - Keep the TinaCloud login modal open with the Log in button busy while the browser redirects to sign in. Before, the modal closed and came back with an idle button until the sign-in page loaded. The site's `onLogin` hook no longer runs before the redirect without a token. It now runs once after the redirect login with the real token, and if it throws, the login is dropped and the error shows in the modal. `TinaCloudAuthProvider.authenticate()` now resolves to an internal marker on the redirect path, where it used to resolve to `undefined`.

- [#8176](https://github.com/tinacms/tinacms/pull/8176) [`68326c7`](https://github.com/tinacms/tinacms/commit/68326c71348a94795dc2090db0df0df06fc843b4) Thanks [@kulesy](https://github.com/kulesy)! - Remove the old TinaCloud login popup. Logging in to TinaCloud now goes straight to the TinaCloud sign-in page and back, with no request to check which login to use first.

- Updated dependencies [[`47c17ff`](https://github.com/tinacms/tinacms/commit/47c17ffe683894216b6029a98cacb694281adc9d)]:
  - @tinacms/bridge@0.4.0
  - @tinacms/mdx@2.4.2
  - @tinacms/schema-tools@2.11.0
  - @tinacms/search@1.2.26

## 3.15.3

### Patch Changes

- [#8024](https://github.com/tinacms/tinacms/pull/8024) [`0463576`](https://github.com/tinacms/tinacms/commit/04635762a184ae3ae5242828145d24f19c873a45) Thanks [@officialasishkumar](https://github.com/officialasishkumar)! - Show an error and return to a usable state when creating a branch fails in the branch switcher, instead of spinning forever and throwing an unhandled rejection.

- [#8038](https://github.com/tinacms/tinacms/pull/8038) [`5e42004`](https://github.com/tinacms/tinacms/commit/5e4200469dded87c2fd561e31450df9008e9ac98) Thanks [@harley-j](https://github.com/harley-j)! - Automatically resolve generated editorial workflow branch name collisions with themed suffixes, and show the final branch name after saving.

- [#8080](https://github.com/tinacms/tinacms/pull/8080) [`f214222`](https://github.com/tinacms/tinacms/commit/f2142226dad67327afb991af8ee8c9e3cccb1817) Thanks [@wicksipedia](https://github.com/wicksipedia)! - Show an error and keep the Log in button usable when the TinaCloud sign-in fails after the redirect back to the site. Before, a failed token exchange left the button busy until the page was reloaded. When the signed-in account has no access to the project, the editor now asks you to log in with a different account.

- [#8010](https://github.com/tinacms/tinacms/pull/8010) [`d58251f`](https://github.com/tinacms/tinacms/commit/d58251fe0e641ecc28c7a444a0f934c3a1de4344) Thanks [@sarahanntolsma-ff](https://github.com/sarahanntolsma-ff)! - Stop the visual editor's preview URL poll from outliving the component. Each mount started a 100ms interval that was never cleared, so navigating within the admin left every earlier interval running and reading the preview frame's location.

- [#8081](https://github.com/tinacms/tinacms/pull/8081) [`015b7a1`](https://github.com/tinacms/tinacms/commit/015b7a14f5589aed868aac342851ee6975615891) Thanks [@harley-j](https://github.com/harley-j)! - Send the file's Content-Type when requesting a TinaCloud upload URL, and upload with the type TinaCloud returns.

## 3.15.2

### Patch Changes

- [#7994](https://github.com/tinacms/tinacms/pull/7994) [`c91c528`](https://github.com/tinacms/tinacms/commit/c91c528f51171ee8a5955831738c2ece5ef8bed2) Thanks [@Tyagiquamar](https://github.com/Tyagiquamar)! - Focus the reference field combobox when visual editing selects it. The reference field ignored `experimental_focusIntent`, so clicking a reference in the preview opened the sidebar without focusing anything.

## 3.15.1

### Patch Changes

- [`124567b`](https://github.com/tinacms/tinacms/commit/124567b2e75e0f00b8d040d096532d8c6176f08f) Thanks [@Tyagiquamar](https://github.com/Tyagiquamar)! - Fix empty, index-less active field group when clicking a tinaField targeting an object list with fields.

- [#7923](https://github.com/tinacms/tinacms/pull/7923) [`a3d56c0`](https://github.com/tinacms/tinacms/commit/a3d56c0272f967b3f7d5bef2143ca12a1b9b17ed) Thanks [@RaphaelFakhri](https://github.com/RaphaelFakhri)! - Validate `required` on string list fields that use `ui.component: 'tags'`. The tags field plugin had no `validate` function, so a required tags field showed no "Required" error and the document saved with no tags. The field now reports "Required" when it holds no tags.

- Updated dependencies [[`80502f8`](https://github.com/tinacms/tinacms/commit/80502f86b0224fb67ec05f0644db71bf5d38fde4), [`19285c6`](https://github.com/tinacms/tinacms/commit/19285c6deeee52c380e8b2fdeafedc9530dc0618)]:
  - @tinacms/mdx@2.4.2

## 3.15.0

### Minor Changes

- [#7606](https://github.com/tinacms/tinacms/pull/7606) [`787c7a9`](https://github.com/tinacms/tinacms/commit/787c7a9daf7740dbfb148d25a74367948bcbaade) Thanks [@dependabot](https://github.com/apps/dependabot)! - Upgrade `react-router-dom` from 6.30 to 7.18, which fixes GHSA-wrjc-x8rr-h8h6 and GHSA-337j-9hxr-rhxg; no 6.x release carries these fixes. React Router 7 requires React 18 or later.

- [#7683](https://github.com/tinacms/tinacms/pull/7683) [`034e88f`](https://github.com/tinacms/tinacms/commit/034e88ff9fb8035b1443397b5d981313a44fa30f) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - Rich-text fields can now colour text. A Text Color dropdown now appears next to Highlight in the default toolbar. Fields with a custom `overrides.toolbar` need `'textColor'` added to it. Coloured text saves as a `<span>` with a `color` style, inside any bold, italic, strikethrough or highlight. The palette can be set per field under `overrides.textColors` (a list of `{ label, value }`).

  Also fixes:
  - Adjacent text with different marks no longer picks up a neighbour's mark on save (e.g. bold italic text followed by italic text saved both as bold).
  - Renderers only apply plain CSS colours, so content can no longer inject arbitrary CSS through a highlight or text colour.

### Patch Changes

- [#7798](https://github.com/tinacms/tinacms/pull/7798) [`53ae895`](https://github.com/tinacms/tinacms/commit/53ae8954de8668e5eeb92d817bfbf12bf39cb17d) Thanks [@andrewwbuilds](https://github.com/andrewwbuilds)! - The date field's time picker now follows `timeFormat`. A format with a 24-hour hour token, such as `HH:mm`, opens a 24-hour picker with no AM/PM select. 12-hour formats and `timeFormat: true` keep the 12-hour picker.

- [#7734](https://github.com/tinacms/tinacms/pull/7734) [`abb7c15`](https://github.com/tinacms/tinacms/commit/abb7c153b2db6cd9bf42da6ddfaa5d2b08029861) Thanks [@wakqasahmed](https://github.com/wakqasahmed)! - List field descriptions now wrap onto multiple lines like other field descriptions, instead of being cut off with an ellipsis.

- Updated dependencies [[`034e88f`](https://github.com/tinacms/tinacms/commit/034e88ff9fb8035b1443397b5d981313a44fa30f)]:
  - @tinacms/mdx@2.4.0
  - @tinacms/schema-tools@2.11.0

## 3.14.4

### Patch Changes

- [#7791](https://github.com/tinacms/tinacms/pull/7791) [`7998180`](https://github.com/tinacms/tinacms/commit/799818046dcea70ea6367199cea025d7ff4b0e3d) Thanks [@sarahanntolsma-ff](https://github.com/sarahanntolsma-ff)! - Give the form's saved/unsaved indicator an accessible name. It was a coloured dot with no text, so its state reached neither a screen reader nor anyone who cannot distinguish the two colours.

- [#7789](https://github.com/tinacms/tinacms/pull/7789) [`15818bc`](https://github.com/tinacms/tinacms/commit/15818bce7a4b83072d2b0d4a9e96025b6ac8f14a) Thanks [@sarahanntolsma-ff](https://github.com/sarahanntolsma-ff)! - Fix the form fields shown after navigating back to a nested block through the breadcrumb. A path ending on a list field rather than on one of its items returned the surrounding group with its field names unprefixed, and an unprefixed name addresses the top of the document. Where a nested list shared a name with a top-level field, the breadcrumb therefore rendered the top-level list under the nested list's templates, and the list's add, remove and reorder reached the wrong array.

- [#7790](https://github.com/tinacms/tinacms/pull/7790) [`12cdee6`](https://github.com/tinacms/tinacms/commit/12cdee614c5273d1f772ee8dc18ce37b91a2197c) Thanks [@sarahanntolsma-ff](https://github.com/sarahanntolsma-ff)! - Report the status code when a failed TinaCloud response carries no status text, and keep the HTTP error when the response body is not JSON. Over HTTP/2 the error read `Unable to complete request, ` with nothing after the comma, and a gateway answering with HTML replaced the error with a JSON parse error. This also applies to creating branches and pull requests, checking the latest version, and polling editorial workflow status.

- [#7738](https://github.com/tinacms/tinacms/pull/7738) [`4f2758e`](https://github.com/tinacms/tinacms/commit/4f2758e3067ca2a2db40593a0e4a1040b51ad127) Thanks [@kulesy](https://github.com/kulesy)! - Error modals now show their own title in the header, size the action button to its label, and link to the TinaCloud troubleshooting guide with descriptive text. `ErrorDialog` now renders as modal content instead of a standalone styled card, and its `title` prop is deprecated in favour of `cms.alerts.error(message, { title })`.

- Updated dependencies []:
  - @tinacms/search@1.2.26

## 3.14.3

### Patch Changes

- [#7658](https://github.com/tinacms/tinacms/pull/7658) [`d281cdf`](https://github.com/tinacms/tinacms/commit/d281cdf3a1dc1d5ef42d2bfd15c29224acc9d201) Thanks [@isaaclombardssw](https://github.com/isaaclombardssw)! - Show an orange border when hovering over a populated image selector.

## 3.14.2

### Patch Changes

- [#7659](https://github.com/tinacms/tinacms/pull/7659) [`36040e7`](https://github.com/tinacms/tinacms/commit/36040e7a94039d3138ba665600b584f6e82b5a80) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - Clicking a number value in visual editing now focuses its input, so editors no longer have to click the field a second time. The number input also keeps the field's `name`.

- [#7642](https://github.com/tinacms/tinacms/pull/7642) [`5b78903`](https://github.com/tinacms/tinacms/commit/5b78903558530ae2837c8ebafed615dd586b6259) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - The sidebar now shows a "See latest Releases" link next to the TinaCMS version. It opens the TinaCMS What's New page in a new tab.

- Updated dependencies [[`dff369c`](https://github.com/tinacms/tinacms/commit/dff369c296f84347ad816ab9f737e74fc8268073), [`e6bf2cf`](https://github.com/tinacms/tinacms/commit/e6bf2cf958e9acffffff73bfe90e492d3491bf05), [`82a7c3b`](https://github.com/tinacms/tinacms/commit/82a7c3be6e493f403050791ed25715a59d824339)]:
  - @tinacms/schema-tools@2.10.1
  - @tinacms/mdx@2.3.0

## 3.14.1

### Patch Changes

- [#7613](https://github.com/tinacms/tinacms/pull/7613) [`ff3088e`](https://github.com/tinacms/tinacms/commit/ff3088e9aae28dea93bd8b9c8cad8f8a33d3a78d) Thanks [@kulesy](https://github.com/kulesy)! - Send the same TinaCloud token from every CMS request. Editorial workflow requests preferred the access token while content requests preferred the ID token, and TinaCloud reads the editor's email from the ID token, so "Save to new branch" failed with "Failed to complete workflow. Please try again." and left an empty branch behind. Both paths now share one helper that prefers the ID token and falls back to the access token, which is what versions before 3.12.1 sent. Ordinary saves are unchanged.

- [#7553](https://github.com/tinacms/tinacms/pull/7553) [`288244e`](https://github.com/tinacms/tinacms/commit/288244efb544f4ad0712002c8609a5dc6f1d83db) Thanks [@harley-j](https://github.com/harley-j)! - Publish a browser-specific Tina client bundle so client components build without resolving Node.js builtins, while server builds retain the filesystem response cache.

- [#7478](https://github.com/tinacms/tinacms/pull/7478) [`b5ad014`](https://github.com/tinacms/tinacms/commit/b5ad014f1ec6c3009b8396315608f1a82efd31c1) Thanks [@Roshan931](https://github.com/Roshan931)! - Associate the toggle field's label with its checkbox. The input now falls back to the form field name for its `id`, so clicking the label toggles the value and screen readers announce the field name.

## 3.14.0

### Minor Changes

- [#7229](https://github.com/tinacms/tinacms/pull/7229) [`2a70b77`](https://github.com/tinacms/tinacms/commit/2a70b77f023f9c6f042de4ae4dcada565c7b9be8) Thanks [@wicksipedia](https://github.com/wicksipedia)! - `<TinaMarkdown>` and `<StaticTinaMarkdown>` accept `null` and `undefined` for `content`. Both components already rendered nothing for these values, and the prop types now match. You can pass an optional rich-text field to them without a guard.

### Patch Changes

- [#7539](https://github.com/tinacms/tinacms/pull/7539) [`901975f`](https://github.com/tinacms/tinacms/commit/901975f9974d92be3d881998741602ae0d99f05e) Thanks [@wicksipedia](https://github.com/wicksipedia)! - Cycle the loading copy through a bank of llama-themed messages in a random order, with a short fade between them. The admin loading page, the sidebar loading placeholder, and the TinaCMS wrapper all share the same message list.

- [#7551](https://github.com/tinacms/tinacms/pull/7551) [`2bbbaaf`](https://github.com/tinacms/tinacms/commit/2bbbaaf809453b4046b09692cec45ec5e4cc2c04) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - URL-encode the pagination cursor in the media list request, so folders whose cursor contains a reserved character load every page instead of repeating the first one.

- [#7529](https://github.com/tinacms/tinacms/pull/7529) [`c5407b7`](https://github.com/tinacms/tinacms/commit/c5407b7f97c922ddace0062a3c8b04d34b921a91) Thanks [@copilot-swe-agent](https://github.com/apps/copilot-swe-agent)! - Replace generic "Please wait" loading copy with more on-brand messaging in the admin loading page, sidebar loading placeholder, and TinaCMS wrapper.

- [#7538](https://github.com/tinacms/tinacms/pull/7538) [`a658075`](https://github.com/tinacms/tinacms/commit/a658075e87aa973a81620a6ff89ff48c11003a0f) Thanks [@kulesy](https://github.com/kulesy)! - Use absolute URLs for the README images so they render on the npm package page.

- [#7520](https://github.com/tinacms/tinacms/pull/7520) [`60db64b`](https://github.com/tinacms/tinacms/commit/60db64bf3e80550fcaf6f9c4ec79c19191c1702c) Thanks [@kulesy](https://github.com/kulesy)! - Revert the final-form family to v4 so edits inside nested panels survive navigating back

  `react-final-form` 7.0.1 resets a field to its initial value whenever it mounts at a path that has no registered field. The sidebar unmounts the parent field set every time you open a group, an object-list item or a block, so on the way back the parent field remounted and was reset, throwing away every unsaved edit made inside the panel. Reported in 3.12.1 as "I have to save each list item before backing out".

  Back to `final-form` 4.20.10, `final-form-arrays` ^3.1.0 and `react-final-form` ^6.5.9 until the upstream fix (final-form/react-final-form#1096) ships.

- [#7522](https://github.com/tinacms/tinacms/pull/7522) [`b57dbf4`](https://github.com/tinacms/tinacms/commit/b57dbf4b56201aef15cd92caa49fd12ab96bbecf) Thanks [@wicksipedia](https://github.com/wicksipedia)! - The admin preview route now resolves its path against the admin's own origin. When the resolved value points elsewhere the preview stays on the site root, raises a warning, and replaces the rejected address in history so neither the address bar nor the back button keeps pointing at the other site.

  The origin trusted for the admin-to-preview message channel is now the admin's own origin rather than one derived from the preview URL, so a URL cannot nominate the origin it is then trusted from.

  The active-field lookup also guards against a preview whose document it cannot read (a cross-origin or sandboxed frame), where it previously threw and unmounted the admin.

- Updated dependencies [[`df35183`](https://github.com/tinacms/tinacms/commit/df351832c37fd0efaf5a06cb6cde9a5ec404201e)]:
  - @tinacms/mdx@2.2.3
  - @tinacms/search@1.2.25

## 3.13.0

### Minor Changes

- [#7477](https://github.com/tinacms/tinacms/pull/7477) [`fd6aaaf`](https://github.com/tinacms/tinacms/commit/fd6aaaf5b85a907c0803bbd20dd1d4f972677589) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - Add `accept` to the image field, restricting which file types the field will take. It takes an extension, a category (`image`, `video`, `audio`, `document`), or an array of either. The field's own dropzone and the media picker's both refuse a file outside it, the picker narrows the library to matching files, and a selection outside it raises an alert instead of being written. `jpg` and `jpeg` are treated as the same type. Existing values are left alone.

- [#7423](https://github.com/tinacms/tinacms/pull/7423) [`7c21906`](https://github.com/tinacms/tinacms/commit/7c2190666b8717eee88c68531c5fd9efdd6ced0e) Thanks [@Aibono1225](https://github.com/Aibono1225)! - Add TinaCloud media rename support to the Media Manager.

  Repo-backed media can now be renamed directly from the Media Manager. Renames on unprotected branches are applied directly, while renames on protected branches use the editorial workflow and create a pull request from a new workflow branch.

  Local media rename behavior is unchanged, and static or self-hosted repo media stores still do not expose the Rename action.

  Renaming does not update existing content references to the old media path. Rename failures from the assets API are surfaced in the UI with their specific error messages.

- [#7494](https://github.com/tinacms/tinacms/pull/7494) [`37f2e6a`](https://github.com/tinacms/tinacms/commit/37f2e6ac4d7e33faed049d5bc224fcb030095ef1) Thanks [@lastenvoy30](https://github.com/lastenvoy30)! - Render semantic `<thead>`/`<th>` for markdown tables in TinaMarkdown

  Markdown (GFM) tables previously rendered every row as `<tbody><td>`, with
  no `<thead>` or `<th>`. That diverges from standard GFM output and breaks
  accessibility (assistive tech relies on `<th>` to associate headers with
  data cells) as well as the `th` component override.

  The first row of a markdown table is now rendered as `<thead><th>`,
  matching the existing behavior for editor-authored MDX tables. Remaining
  rows render as `<tbody><td>` as before. Column alignment is preserved on
  both `<th>` and `<td>`.

  **Breaking change:** sites that styled table headers via `td` or
  `tbody tr:first-child` selectors will need to update those selectors to
  target `th`/`thead` instead.

  **Breaking change:** the default inline `border: 1px solid #EDECF3` on
  `<table>` and the `border`/`padding: 0.25rem` on cells are no longer
  applied, and `align` is no longer leaked onto the DOM as a raw attribute.
  Tables now inherit your stylesheet instead of the inline styles that used
  to beat it on specificity, so a table that rendered as a boxed grid will
  look different until you style it yourself.

### Patch Changes

- [#7495](https://github.com/tinacms/tinacms/pull/7495) [`57707bf`](https://github.com/tinacms/tinacms/commit/57707bff31b1f7512119fe3e58009126ab0f1172) Thanks [@Aibono1225](https://github.com/Aibono1225)! - Show the configured Git author in the editorial workflow save dialog.

  When saving to a new branch, the dialog now shows whether commits will be made as the TinaCloud bot or as you, with a link to change the setting.

- [#7467](https://github.com/tinacms/tinacms/pull/7467) [`2264a16`](https://github.com/tinacms/tinacms/commit/2264a164bd09682ee8cca69e8af5ba324ce20b22) Thanks [@wicksipedia](https://github.com/wicksipedia)! - Download the mermaid diagram library only when a document actually contains a mermaid code block. The rich-text editor imported mermaid at the top of its code-block component, so the admin shipped the whole library to every editor session even when no project file used a diagram. The import now happens inside the code that parses and renders a diagram, which lets the bundler split mermaid into its own chunk. In the kitchen-sink admin build the entry chunk drops from 6,339,116 to 5,698,025 bytes (1,974,875 to 1,823,566 gzipped), and the 635,594-byte mermaid chunk (150,677 gzipped) is fetched on demand instead. A diagram preview shows a placeholder while the chunk loads, and a chunk that fails to load is reported in the same place the editor already reports diagram syntax errors.

- [#7477](https://github.com/tinacms/tinacms/pull/7477) [`fd6aaaf`](https://github.com/tinacms/tinacms/commit/fd6aaaf5b85a907c0803bbd20dd1d4f972677589) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - Make the image field's `accept` work on `list: true` fields, and filter by extension server-side everywhere. The list variant built each item input from a bare `{component: 'image'}`, so a gallery got no dropzone restriction and no insert guard. The local dev server now accepts an `ext` param on `/media/list`, filtering before it paginates, so the media manager's type filter no longer narrows a page after the fact. A `staticMedia` store reports no extension filtering and hides the control rather than showing one that would leave a near-empty grid.

- [#7486](https://github.com/tinacms/tinacms/pull/7486) [`d340dab`](https://github.com/tinacms/tinacms/commit/d340dab38c0356a9aa86f1531e317924b25c68fa) Thanks [@kulesy](https://github.com/kulesy)! - A session that expires mid-edit now returns the user to the login modal on every path. The content API client dispatches `cms:session-expired` and throws a typed `SessionExpiredError` when a GraphQL request comes back 401, and the REST transport (`fetchWithToken`, used by branch listing, billing, editorial-workflow polling, search indexing and the media store) notifies the same flow when a tokened request 401s, so saves, deletes, renames, folder creation and every panel land on the login modal instead of generic error dialogs, misleading unauthorized panels, or a success toast for a save that never ran. The auth wall suppresses new alerts between expiry and re-login so nothing paints over the login modal, session expiries are no longer recorded as save failures in analytics, a transient identity-API failure no longer reads as a logged-out session (one retry, then it surfaces as an error), and custom content APIs keep a console diagnostic for 401 loops caused by backend misconfiguration.

  Also fixes the `registerApi` event bridge this rides on: `api.events` was forwarded to the global bus with an unbound `dispatch`, so the api-to-cms direction documented on `Client.events` has never delivered an event. Both directions now forward, with guards scoped to the in-flight event so nested dispatches still bridge.

- [#7452](https://github.com/tinacms/tinacms/pull/7452) [`aa686c6`](https://github.com/tinacms/tinacms/commit/aa686c64932fca9775fb4a4c06840a2480e6f560) Thanks [@isaaclombardssw](https://github.com/isaaclombardssw)! - Make `shift+Enter` produce a line break that survives a save. Plate inserted a literal `\n`, which markdown re-flowed into a space, so the break vanished everywhere except blockquotes. Code blocks and table cells are unchanged. Fixes #6555 and #7408.

- Updated dependencies [[`d340dab`](https://github.com/tinacms/tinacms/commit/d340dab38c0356a9aa86f1531e317924b25c68fa), [`d0593a3`](https://github.com/tinacms/tinacms/commit/d0593a37a42c9f393bbafea252cf0c1fd6a2f03a), [`dbd9234`](https://github.com/tinacms/tinacms/commit/dbd9234de2c8976e986faaeefd161e3f42520200), [`f48009e`](https://github.com/tinacms/tinacms/commit/f48009ec6cabe28427a430b80299fe92ede5da0d), [`fd6aaaf`](https://github.com/tinacms/tinacms/commit/fd6aaaf5b85a907c0803bbd20dd1d4f972677589), [`fd6aaaf`](https://github.com/tinacms/tinacms/commit/fd6aaaf5b85a907c0803bbd20dd1d4f972677589), [`16b9ca1`](https://github.com/tinacms/tinacms/commit/16b9ca173a8f26e885d8a924a6ff89f0eb062f18)]:
  - @tinacms/schema-tools@2.10.0
  - @tinacms/mdx@2.2.2

## 3.12.1

### Patch Changes

- [#7469](https://github.com/tinacms/tinacms/pull/7469) [`e24fc0e`](https://github.com/tinacms/tinacms/commit/e24fc0eef00ecd4facdcbcdc78548fa8d78627e7) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - Bump the final-form family to the TypeScript releases

  `final-form` 4.20.10 → ^5.0.1, `final-form-arrays` ^3.1.0 → ^4.0.1, `react-final-form` ^6.5.9 → ^7.0.1. All three majors are the same event: a coordinated Flow → TypeScript rewrite published on 2025-06-07 and labelled as carrying no API changes. `react-final-form@7` is where React 19 was added to the peer range, which clears the last unmet peer warning on install outside the GraphiQL chain.

  They must move together because each peers on the next: `react-final-form@7` requires `final-form@^5`, and `final-form-arrays@3` peers on `final-form@^4`. `final-form-set-field-data` stays put — its peer is `>=1.2.0`.

- [#7472](https://github.com/tinacms/tinacms/pull/7472) [`d7cdea7`](https://github.com/tinacms/tinacms/commit/d7cdea75219702574fa78b6adcc90c368e4e71eb) Thanks [@kulesy](https://github.com/kulesy)! - Fix `Button` and `IconButton` not passing `disabled` to the DOM. Both components used the prop only to pick styling (`pointer-events-none`), which blocks the pointer but not the keyboard, so every disabled button in the CMS stayed focusable and could still be activated with Enter or Space. `busy` is now treated as disabled too, closing a double-submit path on in-flight buttons. `disabled` is omitted when `Button` renders as a tag that does not support it (`as='a'`).

- [#7468](https://github.com/tinacms/tinacms/pull/7468) [`00a8b82`](https://github.com/tinacms/tinacms/commit/00a8b826d0f7bd663f5d9069e487606f71b98cfe) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - Drop the deprecated `crypto-js` dependency

  `@tinacms/cli` used it in one place, to generate the default `NEXTAUTH_SECRET` offered during `tinacms init`. `crypto.lib.WordArray.random(16).toString()` is replaced with `randomBytes(16).toString('hex')` from `node:crypto`, which produces the same 32-character hex string. `tinacms` declared the dependency without ever importing it.

- [#7469](https://github.com/tinacms/tinacms/pull/7469) [`e24fc0e`](https://github.com/tinacms/tinacms/commit/e24fc0eef00ecd4facdcbcdc78548fa8d78627e7) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - Declare the field props that `react-final-form`'s index signature used to cover

  `FieldRenderProps` carried `[otherProp: string]: any` in v6, so the extras `FieldsBuilder` passes to every field plugin — `tinaForm`, `index`, `children`, `experimental_focusIntent` — type-checked implicitly. v7's TypeScript rewrite dropped that index signature, so they are now declared on `FieldProps` directly. The rich-text plugin's `rawMode`, `setRawMode` and `rawEditor` are declared on its own props rather than the shared type.

  No runtime change; these props were always being passed.

- [#6763](https://github.com/tinacms/tinacms/pull/6763) [`8d94e35`](https://github.com/tinacms/tinacms/commit/8d94e354d9bb62ce52defb56c1e25ac114b0d971) Thanks [@kulesy](https://github.com/kulesy)! - Fix "Save to new branch" failing with "Branch operation failed" when the derived branch name is not a valid Git ref, e.g. when a collection's `path` has a trailing slash, producing `content/articles//foo.mdx` and the invalid ref `tina/articles//foo`. The default branch name derived from the file path, and any user-typed name, are now normalised to a valid ref: repeated and leading/trailing slashes collapse, characters Git forbids in refs (whitespace, control characters, `~ ^ : ? * [ \` and the `@{` sequence) become hyphens, `..` runs collapse, and leading dots and trailing `.` / `.lock` are stripped per path component. Saving is disabled while the name normalises to an empty string. The same normalisation now runs when creating a branch from the branch switcher and from the deleted-branch recovery modal, and the duplicated `formatBranchName` helpers are unified into a single util (the legacy branch switcher previously deleted invalid characters; it now replaces them with hyphens like the main switcher).

- [#7469](https://github.com/tinacms/tinacms/pull/7469) [`e24fc0e`](https://github.com/tinacms/tinacms/commit/e24fc0eef00ecd4facdcbcdc78548fa8d78627e7) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - Add `data-test` hooks to group-list and blocks field controls

  Mirrors the hooks already on simple list fields, so end-to-end tests can target the add button and field wrapper of an object list or a blocks field without depending on Tailwind classes. Nested fields carry their full path, e.g. `add-item-blocks.0.actions`.

- [#7483](https://github.com/tinacms/tinacms/pull/7483) [`4d08c25`](https://github.com/tinacms/tinacms/commit/4d08c2546f96fa7b8fbef48b19e19c45e24b44d5) Thanks [@kulesy](https://github.com/kulesy)! - Fix two admin regressions that appear once the TinaCloud session check starts failing. Making the collection list settle instead of spinning left the previously fetched data in place, so switching collections rendered the last collection's documents under the new collection's heading; on a fresh mount it left `collection` undefined with no error set, so `GetCollection` ran its auto-open effect against it and threw, which the top-level error boundary caught and replaced the admin with a raw TypeError card. A failed session check now sends the user straight back to the login modal with a "Your session has ended" message, and signing back in returns them to the page they were on. `GetCollection` and `GetDocument` also stop handing `undefined` to their children, showing an "Unable to load" popup for non-auth load failures, and `GetCollection`'s auto-open effect bails out early, which clears the same crash on a failed `fetchCollection`.

- [#7445](https://github.com/tinacms/tinacms/pull/7445) [`37ca62b`](https://github.com/tinacms/tinacms/commit/37ca62b66aadb2cb80daa280a25a390c0bc2e4af) Thanks [@kulesy](https://github.com/kulesy)! - Skip TinaCloud identity requests when no auth token is stored. Logged-out admin loads no longer produce misleading 401/CORS console errors; a clear console message now points at the login popup console instead. Also fixes an unawaited auth guard in GetDocument, stops the document view from loading forever when that guard rejects the request, and fixes an unhandled promise rejection when the project settings request fails.

- [#7469](https://github.com/tinacms/tinacms/pull/7469) [`e24fc0e`](https://github.com/tinacms/tinacms/commit/e24fc0eef00ecd4facdcbcdc78548fa8d78627e7) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - Add `data-test` hooks to list field controls

  The add and delete buttons on `list: true` fields had no stable selector, so end-to-end tests had to target Tailwind classes. Adds `data-test="list-<name>"` on the field wrapper, `data-test="add-item-<name>"` on the add button, and `data-test="delete-item-<name>.<index>"` on the delete button shared with group-list and blocks fields.

  Every hook carries the full field path. The wrapper hook lands on the outer field wrapper, so a nested list's delete buttons are descendants of the outer list's wrapper; a bare id would make `[data-test="list-x"] [data-test="delete-item"]` match the wrong row once lists nest.

- [#7445](https://github.com/tinacms/tinacms/pull/7445) [`37ca62b`](https://github.com/tinacms/tinacms/commit/37ca62b66aadb2cb80daa280a25a390c0bc2e4af) Thanks [@kulesy](https://github.com/kulesy)! - Fix the collection list and collection search hanging on the loading screen when the session check says the user is not signed in. Both now settle and render instead of spinning until the page is reloaded.

- Updated dependencies [[`4f90806`](https://github.com/tinacms/tinacms/commit/4f9080666308063332e16d96d00a75ff7348c011), [`00a8b82`](https://github.com/tinacms/tinacms/commit/00a8b826d0f7bd663f5d9069e487606f71b98cfe), [`00a8b82`](https://github.com/tinacms/tinacms/commit/00a8b826d0f7bd663f5d9069e487606f71b98cfe), [`de5c7d7`](https://github.com/tinacms/tinacms/commit/de5c7d72b67f589f1f5c4bccc5f5677e70cd7e2d)]:
  - @tinacms/mdx@2.2.1
  - @tinacms/search@1.2.24
  - @tinacms/bridge@0.3.1
  - @tinacms/schema-tools@2.9.0

## 3.12.0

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

### Patch Changes

- [#7304](https://github.com/tinacms/tinacms/pull/7304) [`d7a1641`](https://github.com/tinacms/tinacms/commit/d7a16416b1b4bc1ba0e2aabdddcf39ed1e4135d7) Thanks [@brookjeynes-ssw](https://github.com/brookjeynes-ssw)! - refactor: facilitate token refresh through tinacloud

- [#7422](https://github.com/tinacms/tinacms/pull/7422) [`f014558`](https://github.com/tinacms/tinacms/commit/f014558a7ece15964b3b2eda942c02fc609dc32f) Thanks [@dependabot](https://github.com/apps/dependabot)! - Bump `mermaid` to 11.16.1, picking up an upstream security fix (GHSA-c4c3-pg64-4m4v)

- [#7388](https://github.com/tinacms/tinacms/pull/7388) [`17931b7`](https://github.com/tinacms/tinacms/commit/17931b72762afb575505c383ee6355476207a44e) Thanks [@brookjeynes-ssw](https://github.com/brookjeynes-ssw)! - feat: add announcements banner

- [#7216](https://github.com/tinacms/tinacms/pull/7216) [`cf75e5b`](https://github.com/tinacms/tinacms/commit/cf75e5b8dd3209203df9fe1ffbc12a9d965277f9) Thanks [@wicksipedia](https://github.com/wicksipedia)! - Collapse three icon libraries into `lucide-react` (~85 MB).

  `tinacms` declared `react-icons` (84 MB), `lucide-react` (32 MB) and `@heroicons/react` as production dependencies, so every user installed all three. Icon usage is entirely internal admin chrome — there is no icon-picker, no `icon` schema field type, and no dynamic whole-set import — so `react-icons` and `@heroicons/react` have been removed in favour of `lucide-react`, which was already the de-facto house set.

  Not a breaking change for user content, schemas, or plugins: `ScreenPlugin.Icon` is typed `any`, and `CloudConfigOptions` is not publicly exported. The internal `IconType` prop type is now lucide's `LucideIcon`.

  Six icons have no exact lucide counterpart and were substituted: `BsCheckCircleFill`/`BsExclamationOctagonFill` → `CircleCheck`/`OctagonAlert` (lucide is outline-only), `MdSyncProblem` → `RefreshCwOff`, `TbLogs` → `ScrollText`, `BiRename` → `SquarePen`, `MdOutlineDataSaverOff` → `Info`.

- [#7327](https://github.com/tinacms/tinacms/pull/7327) [`5050709`](https://github.com/tinacms/tinacms/commit/5050709dcbbc99530d6b284021c259d098d6455d) Thanks [@brookjeynes-ssw](https://github.com/brookjeynes-ssw)! - feat: when WorkOS is enabled, use a redirect-based workflow for authentication

- [#7216](https://github.com/tinacms/tinacms/pull/7216) [`cf75e5b`](https://github.com/tinacms/tinacms/commit/cf75e5b8dd3209203df9fe1ffbc12a9d965277f9) Thanks [@wicksipedia](https://github.com/wicksipedia)! - Drop `@headlessui/react` (~50 MB).

  Headless UI v2 pulls in the entire React Aria stack (`react-aria` 34.8 MB, `react-stately` 9.4 MB, `@internationalized/*`) — about 50 MB installed — to provide components Radix already covers. `tinacms` was shipping three headless component libraries at once (`@radix-ui/*` in 22 files, `@headlessui/react` in 11, `@ariakit/react` in 1).

  The 11 Headless UI files now use Radix (`Popover`, `DropdownMenu`) and local state, consolidating on the library that was already the majority. No new dependencies were added.

  `Transition`/`TransitionChild` are replaced by a small local equivalent with the same prop API (`show`, `appear`, `enter*`/`leave*`). It uses `element.getAnimations({ subtree: true })` so a parent transition with no classes of its own still waits for its children to finish leaving before unmounting.

- [#7214](https://github.com/tinacms/tinacms/pull/7214) [`bd4df92`](https://github.com/tinacms/tinacms/commit/bd4df92a7e00bd74ee13eaf9f9b584fbb1a864ab) Thanks [@wicksipedia](https://github.com/wicksipedia)! - Stop shipping the `monaco-editor` package (~73 MB).

  Every import of `monaco-editor` in shipped source was **types-only**. The editor itself has always been fetched from a CDN at runtime by `@monaco-editor/loader`, so the 73 MB installed on every user's disk was never executed — and was a different version (0.31.0) from the one that actually runs (0.55.1, the loader's default).

  `monaco-editor` is a _required_ peer dependency of `@monaco-editor/react`, and npm 7+ auto-installs required peers, so removing it from our `dependencies` was not enough on its own. `@tinacms/app` now uses `@monaco-editor/loader` directly — the same loader `@monaco-editor/react` wraps, so the CDN and editor version are unchanged — and `monaco-editor` is kept as a devDependency for its types.

  The copy of the raw editor in `packages/tinacms` was dead code: nothing imported it, it was not exported, and its `parseMDX`/`stringifyMDX` were stubs returning empty values. The live raw editor lives in `@tinacms/app` and is injected into `tinacms` as the `rawEditor` prop. It has been deleted, letting `tinacms` drop both monaco packages entirely.

  No behaviour change: raw MDX mode still loads the same editor from the same CDN.

- [#6403](https://github.com/tinacms/tinacms/pull/6403) [`566f977`](https://github.com/tinacms/tinacms/commit/566f9775bc306f1a41806a29eb22182700765974) Thanks [@JackDevAU](https://github.com/JackDevAU)! - Fix the preview iframe going unresponsive after resizing the sidebar.

  Dragging the resize handle used to disable pointer events on the entire app so the drag would survive the cursor crossing into the preview. Releasing the drag over the preview left it dead to clicks and scrolling until you clicked the sidebar again. The handle now uses pointer capture, which keeps the drag targeting the handle without touching the rest of the page, so the preview stays interactive throughout.

  Also corrects the handle's fullscreen guard, which read a `fullscreen` key the sidebar context has never provided and so never fired. No behaviour change today, since nothing currently puts the sidebar into the fullscreen display state.

- [#7233](https://github.com/tinacms/tinacms/pull/7233) [`5f14d96`](https://github.com/tinacms/tinacms/commit/5f14d96fdba3d7a143827fc1cac9c7964c3f9b01) Thanks [@wicksipedia](https://github.com/wicksipedia)! - Add a dedicated `@tinacms/mdx/sanitize-url` subpath export containing just the URL-scheme sanitizer, and point `tinacms`'s rich-text renderer (`TinaMarkdown` / `StaticTinaMarkdown`) at it instead of the root `@tinacms/mdx` entry. Previously, importing `sanitizeUrl` pulled in `@tinacms/mdx`'s full remark/mdast/micromark markdown-parsing bundle (~2MB) into every site's client bundle, even though rich-text rendering only needs the ~15-line sanitizer. The root `@tinacms/mdx` export of `sanitizeUrl` is unchanged and still works.

- [#7322](https://github.com/tinacms/tinacms/pull/7322) [`b6199da`](https://github.com/tinacms/tinacms/commit/b6199da1eeea7de01d5216c9b50c9e158440f891) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - The media manager now lists assets from the v2 assets-api endpoint. Uploads and deletes are unchanged and stay on v1. Listing behaviour is identical — this is a transport-only move that sets up media search.

- [#7231](https://github.com/tinacms/tinacms/pull/7231) [`5112e60`](https://github.com/tinacms/tinacms/commit/5112e60bd0c98f6de36f63dbf068d252993e586f) Thanks [@wicksipedia](https://github.com/wicksipedia)! - Remove dead code left over from the `monaco-editor` removal in the mdx field plugin.

- [#7428](https://github.com/tinacms/tinacms/pull/7428) [`8c8e297`](https://github.com/tinacms/tinacms/commit/8c8e297efb12324f23785a5f8f7acbceeb3f0a4a) Thanks [@wicksipedia](https://github.com/wicksipedia)! - Give the exported Plate plugin arrays (`plugins`, `viewPlugins`, `createEditorPlugins`) an explicit type, so their emitted declarations no longer carry a `.pnpm/` store path.

  The Plate satellite packages take `@udecode/plate` as a peer and never depend on `@udecode/plate-core` directly, so pnpm resolves it through the hoisted store. Once `@tinacms/rich-text` brought in a React 19 copy, the hoisted pick could land on a variant that nothing in `tinacms` is able to name, and `tsc` then failed with TS2742 rather than emit a declaration. Which copy wins varies per install, so the failure came and went.

- Updated dependencies [[`d7a1641`](https://github.com/tinacms/tinacms/commit/d7a16416b1b4bc1ba0e2aabdddcf39ed1e4135d7), [`5050709`](https://github.com/tinacms/tinacms/commit/5050709dcbbc99530d6b284021c259d098d6455d), [`064b78e`](https://github.com/tinacms/tinacms/commit/064b78e9407d5d7f91ab11dd8b99de8f8ac38ab1), [`a0e0d2e`](https://github.com/tinacms/tinacms/commit/a0e0d2e8d573abfbfb5a3d277ffe1c2b6d692e37), [`2860f56`](https://github.com/tinacms/tinacms/commit/2860f569b3f4f8f6115ee4399af855ea3baa61e1), [`5f14d96`](https://github.com/tinacms/tinacms/commit/5f14d96fdba3d7a143827fc1cac9c7964c3f9b01), [`4b7d9b9`](https://github.com/tinacms/tinacms/commit/4b7d9b9f116f7f649aae1a573c838a663f97d99d)]:
  - @tinacms/schema-tools@2.9.0
  - @tinacms/mdx@2.2.0
  - @tinacms/bridge@0.3.1
  - @tinacms/search@1.2.23

## 3.11.0

### Minor Changes

- [#7235](https://github.com/tinacms/tinacms/pull/7235) [`908fe7d`](https://github.com/tinacms/tinacms/commit/908fe7ddc1c01a2c091f1e4f3c1b00f3696577b4) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - Editorial-workflow saves (Save draft / Save to a new branch, and the media create-branch flow) now run a single branch-list lookup instead of two sequential ones, roughly halving the delay before the progress modal appears.

### Patch Changes

- [#7194](https://github.com/tinacms/tinacms/pull/7194) [`711ba30`](https://github.com/tinacms/tinacms/commit/711ba30f6e8955bbcea134fd22a5b498b7734325) Thanks [@kulesy](https://github.com/kulesy)! - `Button` now renders the shared loading-dots indicator automatically when `busy`, so every busy button gets a consistent spinner instead of each call site wiring its own (and some, like the account password form, were missing it entirely). The dots inherit the button text color so they stay visible across variants.

- [#7161](https://github.com/tinacms/tinacms/pull/7161) [`566af78`](https://github.com/tinacms/tinacms/commit/566af78ded66891edeb6fdf928b6543d45ac76fd) Thanks [@ahfoysal](https://github.com/ahfoysal)! - Keep folder collection views open when they only contain one document.

- [#7251](https://github.com/tinacms/tinacms/pull/7251) [`b8df6ee`](https://github.com/tinacms/tinacms/commit/b8df6eeee85b603406d204042a5ef95d49e8a9cf) Thanks [@kulesy](https://github.com/kulesy)! - Fix the rich-text link popover not appearing when adding or editing a link.

  Since the popover was moved into a portal on `document.body`, `plate-floating`'s inline `z-index: 50` overrode its `z-[999999]` class, so it rendered behind the form field wrappers (which use z-index up to 1000) and was invisible. It now sits above them, so clicking the link button shows the URL input as expected.

- [#7204](https://github.com/tinacms/tinacms/pull/7204) [`59efccc`](https://github.com/tinacms/tinacms/commit/59efcccd3f1713870e40ebd9db25659cd6357237) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - Show a clear error when repo-based media is used with a self-hosted site, instead of a misleading "Bad Route" message.

- [#7213](https://github.com/tinacms/tinacms/pull/7213) [`056ffc2`](https://github.com/tinacms/tinacms/commit/056ffc22dc87b0040281054f4140c6260c22ea1f) Thanks [@wicksipedia](https://github.com/wicksipedia)! - Publish internal package references as ranges instead of exact versions.

  Internal dependencies were declared as `workspace:*`, which pnpm expands to an **exact version** when publishing (`"tinacms": "3.10.0"`), not a range. An exact pin cannot deduplicate against the version a consumer has already installed, so npm nests a second — and third — complete copy of `tinacms` and its dependency tree. In a stock Astro + TinaCMS blog this produced three copies of `tinacms`, three of `mermaid` (186 MB), five of `date-fns` (151 MB), and four of `typescript` (88 MB): about **320 MB of duplication**.

  The same expansion applied to `peerDependencies`, so packages such as `next-tinacms-cloudinary` and `tinacms-authjs` published `"tinacms": "3.10.0"` as a _peer_ — requiring consumers to have that exact version or hit an `ERESOLVE` conflict, and forcing a republish of every dependent on each `tinacms` release.

  Switching these to `workspace:^` publishes them as caret ranges (`^3.10.0`), which deduplicate normally and let `onlyUpdatePeerDependentsWhenOutOfRange` do its job.

- Updated dependencies [[`cdbf469`](https://github.com/tinacms/tinacms/commit/cdbf469d96d8a3bcf5d3096d53907a06eaaed7f2), [`056ffc2`](https://github.com/tinacms/tinacms/commit/056ffc22dc87b0040281054f4140c6260c22ea1f)]:
  - @tinacms/bridge@0.3.1
  - @tinacms/mdx@2.1.11
  - @tinacms/search@1.2.23

## 3.10.1

### Patch Changes

- Updated dependencies [[`4b4e139`](https://github.com/tinacms/tinacms/commit/4b4e1395c8c2a1a4a9d95daad397dbcfff64e47d)]:
  - @tinacms/mdx@2.1.10
  - @tinacms/search@1.2.22

## 3.10.0

### Minor Changes

- [#7136](https://github.com/tinacms/tinacms/pull/7136) [`c809733`](https://github.com/tinacms/tinacms/commit/c809733ce8037d81937e81f0c8781a6cf222099b) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - editorial workflow - add toggle to switch PRs created between draft and ready to review mode

### Patch Changes

- [#7141](https://github.com/tinacms/tinacms/pull/7141) [`3a1b39a`](https://github.com/tinacms/tinacms/commit/3a1b39ad9a2bbeb82a539fbca6985d5b714238dd) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - Update `@radix-ui/*` dependencies to their latest patch/minor releases and remove the unused `@radix-ui/react-checkbox` dependency

- [#7140](https://github.com/tinacms/tinacms/pull/7140) [`de4a807`](https://github.com/tinacms/tinacms/commit/de4a80771e83afa8502f834227351cff54c5f236) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - Add a PostHog `editorial-workflow-save` event that records which save option was used in the "Save changes to new branch" modal (draft, ready for review, or publish), whether the save succeeded, and the failure reason when it didn't.

- [#7138](https://github.com/tinacms/tinacms/pull/7138) [`8497110`](https://github.com/tinacms/tinacms/commit/8497110ada7554f97807ce7a09a3624b5efc5713) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - Editorial workflow: replace the draft / ready-for-review toggle in the "Save changes to new branch" modal with a save-options dropdown (Save draft, Save (ready for review), Save and publish). The split button's main action reflects the editor's last choice (default Save draft, remembered via localStorage), and Save and publish is disabled with a tooltip on protected branches.

- [#7131](https://github.com/tinacms/tinacms/pull/7131) [`22d0c0d`](https://github.com/tinacms/tinacms/commit/22d0c0d095b79e116677a798d07b35591ccb816e) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - move floatingtoolbar for links to a react portal

- [#7123](https://github.com/tinacms/tinacms/pull/7123) [`5148d67`](https://github.com/tinacms/tinacms/commit/5148d679049bc53e34b287a586bc721db7cb7710) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - refactor: replace hardcoded error-message string checks with shared error-identifier constants in `@tinacms/schema-tools`, so producers and consumers reference one source of truth instead of fragile `error.message.includes('...')` matching (#6777)

- [#7143](https://github.com/tinacms/tinacms/pull/7143) [`ff10e65`](https://github.com/tinacms/tinacms/commit/ff10e657e48f1acc67cafd3e1a99bef23c8ac419) Thanks [@kulesy](https://github.com/kulesy)! - Unify folder-name validation with the document-filename and backend `relativePath` allowlist. The Create Folder modal now rejects names with disallowed characters (e.g. spaces) inline instead of letting the request fail on the backend, and a project-level `folderNameRegex` is layered on top of that baseline. The allowlist lives in a single shared constant in `@tinacms/schema-tools`.

- [#7128](https://github.com/tinacms/tinacms/pull/7128) [`b53a51c`](https://github.com/tinacms/tinacms/commit/b53a51c92ee8ddecbb654f5b57c7d10673a06626) Thanks [@Aibono1225](https://github.com/Aibono1225)! - Harden message handling in the `useEditState` hook so it validates the sender of incoming `message` events, matching the `isFromAdmin(event, trustedAdminOrigins)` check already used by `useTina`. The hook now also removes its `message` listener on unmount. Legitimate admin→preview behavior is unchanged.

- Updated dependencies [[`5148d67`](https://github.com/tinacms/tinacms/commit/5148d679049bc53e34b287a586bc721db7cb7710), [`ff10e65`](https://github.com/tinacms/tinacms/commit/ff10e657e48f1acc67cafd3e1a99bef23c8ac419)]:
  - @tinacms/schema-tools@2.8.3
  - @tinacms/mdx@2.1.9
  - @tinacms/search@1.2.21

## 3.9.4

### Patch Changes

- [#6939](https://github.com/tinacms/tinacms/pull/6939) [`c1994b3`](https://github.com/tinacms/tinacms/commit/c1994b36907710aeb36fd114fa6d0a8a0e1210d0) Thanks [@isaaclombardssw](https://github.com/isaaclombardssw)! - feat(tinacms): add a back-to-collection breadcrumb on the admin editor/create pages and in the visual editor sidebar, switch the breadcrumb separator from a chevron to a slash, show only the filename (not the full folder path) in the root breadcrumb across both editors, and truncate long crumbs so the trail no longer overflows

- [#7062](https://github.com/tinacms/tinacms/pull/7062) [`caadf1f`](https://github.com/tinacms/tinacms/commit/caadf1f68ec602277bcd4225a69c13fdc5402f7b) Thanks [@isaaclombardssw](https://github.com/isaaclombardssw)! - Improve global collection UX: global collections now appear once in the sidebar "Site" section (globe icon) instead of being duplicated under Collections, open directly in the form instead of a popup modal, and single-document global collections skip the document list and go straight to the form. Global collections with zero or multiple documents fall through to the normal list view.

- [#7058](https://github.com/tinacms/tinacms/pull/7058) [`5ba482b`](https://github.com/tinacms/tinacms/commit/5ba482b9c10d76ea7f7bea2a442a8999824736a8) Thanks [@Aibono1225](https://github.com/Aibono1225)! - Fix Local Mode banner for absolute contentApiUrlOverride

- [#7103](https://github.com/tinacms/tinacms/pull/7103) [`8a86ffa`](https://github.com/tinacms/tinacms/commit/8a86ffa045af8ff6dfa0ebc2775cf3b7b810d238) Thanks [@wicksipedia](https://github.com/wicksipedia)! - Move `moment-timezone` to devDependencies so its timezone database no longer ships in the admin bundle. It was loaded via a non-tree-shakeable side-effect import, but production code never used the `moment.tz` API (only a unit test did). Removes ~39 KB gzip (~732 KB uncompressed) from the first admin load. No behavior change.

- [#7105](https://github.com/tinacms/tinacms/pull/7105) [`19fcbdd`](https://github.com/tinacms/tinacms/commit/19fcbdd90a33a66c437b0f91e325a8609022e0cc) Thanks [@wicksipedia](https://github.com/wicksipedia)! - Remove the dead `mdx-field-plugin/plate/plugins/ui/icons.tsx` module (398 lines of unused inline-SVG icons). Its single consumed export (`EllipsisIcon`) now resolves from the shared `plate-ui/icons` module. No behavior change.

- [#7063](https://github.com/tinacms/tinacms/pull/7063) [`871ce31`](https://github.com/tinacms/tinacms/commit/871ce31531d3d7dc379ec7d58cf427984dd6620a) Thanks [@18-th](https://github.com/18-th)! - Remove unused `add` dependency

- [#7088](https://github.com/tinacms/tinacms/pull/7088) [`d44558e`](https://github.com/tinacms/tinacms/commit/d44558e9b4502d4f4fc2c970d22985339fe2b6ce) Thanks [@Aibono1225](https://github.com/Aibono1225)! - Fix media upload/delete paths to prevent access to storage keys outside mediaRoot.

- [#7107](https://github.com/tinacms/tinacms/pull/7107) [`4801b21`](https://github.com/tinacms/tinacms/commit/4801b21f31455d3ce6cb33e6233148caba9921c6) Thanks [@wicksipedia](https://github.com/wicksipedia)! - Standardize date handling on date-fns and remove the moment stack. `@tinacms/graphql` moves to date-fns v4 (collapsing the previous v2/v4 split), and `tinacms` drops `moment`, `moment-timezone`, and `react-datetime`. The date-field display label now formats with date-fns via a non-breaking moment→date-fns token converter, so existing `dateFormat`/`timeFormat` schemas (moment token syntax) keep working unchanged. Also removes the orphaned vendored react-datetime views. Net effect: the admin bundle no longer ships moment (~18.6 KB gzip smaller first load).

- Updated dependencies [[`e74a7d6`](https://github.com/tinacms/tinacms/commit/e74a7d62ee1dce7386b5aaf5ebaf569d3adcd247), [`5ba482b`](https://github.com/tinacms/tinacms/commit/5ba482b9c10d76ea7f7bea2a442a8999824736a8), [`d44558e`](https://github.com/tinacms/tinacms/commit/d44558e9b4502d4f4fc2c970d22985339fe2b6ce)]:
  - @tinacms/schema-tools@2.8.2
  - @tinacms/search@1.2.20
  - @tinacms/mdx@2.1.8
  - @tinacms/bridge@0.3.0

## 3.9.3

### Patch Changes

- [#7055](https://github.com/tinacms/tinacms/pull/7055) [`42760d8`](https://github.com/tinacms/tinacms/commit/42760d8f5afd201107e27e274308af37f96ba8d0) Thanks [@Aibono1225](https://github.com/Aibono1225)! - Fix crash when reopening Global Configuration after navigating to a collection in the admin

- [#7056](https://github.com/tinacms/tinacms/pull/7056) [`c491fc5`](https://github.com/tinacms/tinacms/commit/c491fc55e612725f5d775eeb1fdf3f8ba82314fa) Thanks [@Aibono1225](https://github.com/Aibono1225)! - Harden cross-window message handling and rich-text URL sanitization.

  Adds stricter origin/source checks for trusted message flows, use explicit target origins for preview iframe message, and applies URL sanitization to slatejson rich-text parsing and default rich-text link/image rendering.

- Updated dependencies [[`c491fc5`](https://github.com/tinacms/tinacms/commit/c491fc55e612725f5d775eeb1fdf3f8ba82314fa)]:
  - @tinacms/mdx@2.1.7
  - @tinacms/search@1.2.19

## 3.9.2

### Patch Changes

- Updated dependencies []:
  - @tinacms/search@1.2.18

## 3.9.1

### Patch Changes

- [#7028](https://github.com/tinacms/tinacms/pull/7028) [`7b539b8`](https://github.com/tinacms/tinacms/commit/7b539b8e7d7d9f4451b5fd36a04d26b734f7d78e) Thanks [@JackDevAU](https://github.com/JackDevAU)! - Skip the filesystem-backed response cache on edge runtimes (Cloudflare Workers, Vercel Edge) where Node's `fs` API is present but unusable, which could otherwise hang concurrent identical queries. Adds a `cache` option to `createClient` to force-disable the cache.

## 3.9.0

### Minor Changes

- [#7009](https://github.com/tinacms/tinacms/pull/7009) [`a8dd9af`](https://github.com/tinacms/tinacms/commit/a8dd9af056b17a8faeaa621bbf7722a62b396cf8) Thanks [@JackDevAU](https://github.com/JackDevAU)! - chore: remove deprecated code

- [#6902](https://github.com/tinacms/tinacms/pull/6902) [`b9d561f`](https://github.com/tinacms/tinacms/commit/b9d561fcea56185f0f146d2bdb1b510caab180d3) Thanks [@18-th](https://github.com/18-th)! - Support Tina media uploads and deletes in the editorial workflow on protected branches. Media changes now prompt for a branch, write to that branch, switch the editor to it after the media operation succeeds, and continue through indexing and pull request creation with the same workflow progress UI as content edits.

  Editorial workflow pull request titles now replace all dashes in the branch name with spaces for both content and media changes.

### Patch Changes

- [#7010](https://github.com/tinacms/tinacms/pull/7010) [`916bd43`](https://github.com/tinacms/tinacms/commit/916bd43de1b563854fac65a74ecf04f946ebda56) Thanks [@JackDevAU](https://github.com/JackDevAU)! - Remove deprecated GitClient.onSubmit alias

## 3.8.4

### Patch Changes

- [#6974](https://github.com/tinacms/tinacms/pull/6974) [`c7b366c`](https://github.com/tinacms/tinacms/commit/c7b366c5de66b1a3f086c1f11954225e55430324) Thanks [@JackDevAU](https://github.com/JackDevAU)! - feat: add toolbar override settings "headingLevels" for h1,h2,etc
  fix: fixes some incorrect react hook calls
- Updated dependencies [[`c7b366c`](https://github.com/tinacms/tinacms/commit/c7b366c5de66b1a3f086c1f11954225e55430324)]:
  - @tinacms/schema-tools@2.8.1
  - @tinacms/search@1.2.17
  - @tinacms/mdx@2.1.6

## 3.8.3

### Patch Changes

- [#6947](https://github.com/tinacms/tinacms/pull/6947) [`7be8175`](https://github.com/tinacms/tinacms/commit/7be81751a6b93f785d347e759e91f024bb12c452) Thanks [@MirkaJuliet34](https://github.com/MirkaJuliet34)! - Aligned rich text editor typography class names with the actual font used and updated related references.

## 3.8.2

### Patch Changes

- [#6940](https://github.com/tinacms/tinacms/pull/6940) [`33feeac`](https://github.com/tinacms/tinacms/commit/33feeacf6585be2736a0a14c5a800c1b6db34e44) Thanks [@isaaclombardssw](https://github.com/isaaclombardssw)! - fix(tinacms): trim whitespace from search input before querying

- [#6950](https://github.com/tinacms/tinacms/pull/6950) [`8ac0776`](https://github.com/tinacms/tinacms/commit/8ac0776dea0c0650a5e5098c143b24c17fc25b8e) Thanks [@RonGamzu](https://github.com/RonGamzu)! - Fix typos: rename misspelled `notifiySubscribers` to `notifySubscribers` and correct "Error occured" to "Error occurred" in CLI error messages

- [#6929](https://github.com/tinacms/tinacms/pull/6929) [`b9eaf61`](https://github.com/tinacms/tinacms/commit/b9eaf61c28c25814ae65b5fbe72d5b33df0b3596) Thanks [@Aibono1225](https://github.com/Aibono1225)! - Fix dropdown options being hidden behind other fields.

- [#6926](https://github.com/tinacms/tinacms/pull/6926) [`cf73a11`](https://github.com/tinacms/tinacms/commit/cf73a115c3a58fac26e2518734dd3cb49133260d) Thanks [@Aibono1225](https://github.com/Aibono1225)! - Fix optional datetime fields auto-filling with the current date when no value is set

- [#6938](https://github.com/tinacms/tinacms/pull/6938) [`4757225`](https://github.com/tinacms/tinacms/commit/475722599ff350b45bfdb4f7a6af2e37d33c81c3) Thanks [@isaaclombardssw](https://github.com/isaaclombardssw)! - chore(deps): upgrade react-router-dom from 6.3.0 to ^6.30.3 to resolve GHSA-9jcx-v3wj-wh4m (unexpected external redirect via untrusted paths)

- Updated dependencies [[`0509095`](https://github.com/tinacms/tinacms/commit/0509095601fedc87f05a622e219e6414ef51a6b6), [`542c781`](https://github.com/tinacms/tinacms/commit/542c781b4f7a6ff5b5481bd88329f60c9bf3b57d), [`df50cbf`](https://github.com/tinacms/tinacms/commit/df50cbf35536bf2028a742832aebd57701dc3bb6), [`d622ac5`](https://github.com/tinacms/tinacms/commit/d622ac5c0205adfc1b5cd8fe5f42045e579029c3), [`a8c8f08`](https://github.com/tinacms/tinacms/commit/a8c8f08012d30c5ed0df67ad2b04b805a9434784)]:
  - @tinacms/bridge@0.3.0
  - @tinacms/schema-tools@2.8.0
  - @tinacms/mdx@2.1.5
  - @tinacms/search@1.2.16

## 3.8.1

### Patch Changes

- Updated dependencies []:
  - @tinacms/search@1.2.15

## 3.8.0

### Minor Changes

- [#6771](https://github.com/tinacms/tinacms/pull/6771) [`95758a0`](https://github.com/tinacms/tinacms/commit/95758a0ad31ec96aa652f247211a769e82a37cbb) Thanks [@wicksipedia](https://github.com/wicksipedia)! - ✨ **Visual editing for Astro — without React.**

  TinaCMS visual editing previously required `useTina()`, a React hook that subscribes to admin postMessages and re-renders the page tree. That made it a hard sell for Astro: the framework is built around shipping zero JS by default, and the existing `examples/astro/kitchen-sink` worked around the React requirement by hydrating React inside the editor iframe — exactly the pattern Astro authors avoid.

  This release ships a vanilla-JS bridge that brings the same click-to-focus, live-update, and form-syncing UX to Astro components, Hugo templates, plain HTML — anything that can emit a `data-tina-form` payload per query.

  **New package: `@tinacms/bridge`**

  A ~2 KB gzipped, zero-dependency ESM bundle that speaks the existing TinaCMS admin postMessage protocol. No React in the page tree, no client islands, no hydration cost outside the editor iframe.

  Astro projects install `@tinacms/astro` instead and the bundled integration's middleware auto-injects everything on edit-mode responses. Direct `@tinacms/bridge` consumption is for non-Astro frontends:

  ```html
  <head>
    <div
      data-tina-form='{"id":"…","query":"…","variables":{},"data":{}}'
      hidden
    ></div>
    <script type="module">
      import { init } from "/_tina/bridge.js";
      init();
    </script>
  </head>
  ```

  The bridge submodules:
  - **`init()`** — top-level entry. Detects iframe embedding, registers all `[data-tina-form]` payloads with the admin (with retry, since the bridge boots faster than the admin's listener), wires data updates and click-to-focus.
  - **`refreshForms()`** — re-scans the DOM after soft navigations (Astro view transitions, Turbo, htmx). Posts `close` for forms that left and `open` for forms that appeared.
  - **`tinaField()`** — framework-free field-id helper, identical API to `tinacms/dist/react`'s export. Use on any element to make it click-to-edit.
  - **`@tinacms/bridge/preview`** — server-side helper for non-React frameworks. `readOverlay(request, queryId)` returns the unsaved form data the admin is editing, so per-route refresh endpoints can re-render with overlay data on every keystroke.

  **How edits flow without re-rendering React**

  The bridge takes a soft-refresh approach instead of in-place reconciliation. Mark editable regions with `data-tina-island="<endpoint-url>"`; on every form change the bridge POSTs the current overlay to that endpoint, the server renders the matching component to an HTML fragment, and the bridge swaps it into the live DOM. Per-island scoped — editing the hero refetches only the hero, not the whole page. The transport is JSON-over-POST so UTF-8 (em-dashes, smart quotes, emoji) and large rich-text bodies round-trip without size or charset limits.

  **The protocol stays stateless** — admin pushes already-resolved data to the bridge, bridge forwards it to the island endpoint, endpoint reads it via `readOverlay()` instead of hitting the canonical content store. Works identically against self-hosted Tina, TinaCloud, or any GraphQL endpoint. No backend changes shipped.

  **`tinacms`: framework-free `tinaField` subpath**

  `tinaField()` was already pure — just reads `_content_source` metadata. It's now exported from `tinacms/tina-field` as a standalone module so non-React frontends can import it without pulling React (and Plate, and dnd-kit, and ~50 other React deps) into their bundle. The existing `tinacms/dist/react` re-export keeps the public API stable.

  **Reference example: `examples/astro/visual-editing`**

  A new Astro 5 example that mirrors `examples/astro/kitchen-sink` field-for-field — same six collections (Tag, Author, Global, Post, Blog, Page), same shared content via `localContentPath`, same eight routes — but rendered with pure Astro components instead of React islands. Includes:
  - The **`@tinacms/astro` package's `TinaMarkdown`** — a vanilla Astro rich-text renderer that walks the Plate AST Tina returns, dispatches custom MDX components (NewsletterSignup, BlockQuote, DateTime, code blocks) by name to authored Astro components — the same `components` map shape as `TinaMarkdown` from `tinacms/dist/rich-text`, but emitting Astro markup
  - An island-refresh pattern: one dynamic endpoint at `src/pages/tina-island/[name].ts` backed by a registry in `src/lib/islands.ts`. The endpoint uses Astro's `experimental_AstroContainer` to render the matching component as a fragment-only response. Adding a new editable region is one entry in the registry
  - Multi-form pages: layout fetches global, route fetches its primary collection, both register independently — admin shows the right form based on which marked element you click
  - A **`requestWithMetadata()`** helper wrapping every data load so the same code path runs in production (no overlay → real fetch) and inside the editor (overlay → use the bridge payload). Production builds ship zero bridge JS to non-admin visitors

  **Why this matters for the Astro community**

  Astro is the second-most-starred meta-framework on GitHub and grew specifically because authors care about runtime cost. Every previous attempt to integrate a React-based CMS into Astro carried the same caveat: "but you'll need to ship React for editing." That caveat is now gone. The bridge is the smallest piece of JS that can deliver Tina's full editing experience — click to focus, live preview as you type, click-to-edit overlays — to a framework whose audience explicitly didn't sign up for React.

  **Known content-shape note**

  For nested MDX components in rich-text bodies (e.g. `<NewsletterSignup>` inside a post's `_body`) to render via the Astro renderer instead of as raw HTML, the content needs to be authored through the Tina editor — which inserts them as MDX templates that Tina parses into `mdxJsxFlowElement` nodes. Hand-authored `<Component>` syntax in the markdown source is currently parsed as `html` by Tina's MDX layer; same behaviour as the React renderer. Worth flagging up-front for anyone migrating existing markdown content.

  **Soft-navigation support: `refreshForms()`**

  `init()` scans `[data-tina-form]` elements once on first load and captures the resulting set in closure. Sites using Astro's `<ClientRouter />` (or any view-transitions setup that swaps the DOM without a full reload) would post the first page's forms to the admin and never refresh them — navigating between docs inside the editor iframe left the sidebar showing the previous page's form.

  `refreshForms()` re-scans the live DOM, diffs against the previously-mounted set, and posts `close` for forms that disappeared and `open` (with the same retry-until-acked behaviour as `init`) for forms that appeared. The one-time global listeners — `click` capture, the `updateData` ack handler, the `beforeunload` close — stay bound across refreshes, so calling it on every navigation is cheap and idempotent. The Astro integration wires it to `astro:page-load` automatically.

  **Sticky edit-mode**

  A `__tina_edit` session cookie (SameSite=Strict, gated on `Sec-Fetch-Dest: iframe`) keeps the iframe in edit mode across in-iframe link clicks — without it, clicking a link inside the preview drops the `/admin/` Referer and the next request falls out of edit mode. Top-level visitors never get edit mode because the dest check fails before the cookie is consulted, so production HTML is unaffected.

  **Out of scope (follow-ups)**
  - Hugo / Eleventy adapters using the same bridge — the contract is framework-free, just needs an integration guide
  - TinaCloud overlay channel — not needed; the stateless POST protocol works against any backend

- [#6765](https://github.com/tinacms/tinacms/pull/6765) [`9e7eba9`](https://github.com/tinacms/tinacms/commit/9e7eba9f290c935cd56569421de88b5adfac65d8) Thanks [@kulesy](https://github.com/kulesy)! - Forward the editor's current branch to the TinaCloud assets-api on every cloud media call, and fix staging URL handling for multi-segment branches

  `TinaMediaStore` now appends `?branch=<encodedBranch>` to its `upload_url`, `list`, and `delete` requests so that — once the assets-api opts an app into branch-aware media — uploads, listings, and deletions are scoped to the branch the editor is on, instead of always hitting the production branch. The branch is read from `Client.branch` (already URL-encoded) and decoded then re-encoded at the use site to avoid double-encoding.

  The query parameter is ignored by assets-api versions that do not parse it, so this change is safe to deploy ahead of the server-side rollout. Local mode is unaffected.

  `@tinacms/graphql`'s media URL resolver now formats staging URLs as `/__staging/<branch>/__file/<path>` instead of `/__staging/<encoded-branch>/<path>`. The previous form broke for branches containing `/` (e.g. `feat/my-branch`) because CloudFront decodes paths before downstream components see them, so the S3 write key (with a literal `%2F`) wouldn't match the decoded read path. The `__file` delimiter lets the branch contribute its natural `/` segments while still marking where the file path begins.

  Note: staging URLs produced by `@tinacms/graphql@2.3.0`–`2.3.1` use the old format and will not round-trip through this version's `resolveMediaCloudToRelative`. Branch-aware media is gated server-side and has not been enabled for any tenant yet, so no persisted data is expected to be affected — but if you turned it on for testing, regenerate the affected field values from the editor after upgrading.

  After a successful cloud upload `TinaMediaStore.persist()` now resolves its return value from the assets-api `list` endpoint instead of constructing each `Media.src` locally — the server is the source of truth for the canonical URL (including the staging-branch path and per-stage CDN host). The `MediaStore.persist()` contract is preserved, so the returned items still flow through the media manager and the image-field drop handler.

  Also reserves an optional `rename?(from, to)` hook on the `MediaStore` interface as a future extension point — no implementation yet.

### Patch Changes

- [#6694](https://github.com/tinacms/tinacms/pull/6694) [`723632b`](https://github.com/tinacms/tinacms/commit/723632b050b1e9502c46215fd6e8e548cc108ac0) Thanks [@alhafoudh](https://github.com/alhafoudh)! - Fix crash in `getFieldGroup` when editing deeply nested rich-text fields (3+ levels) with templates. The method used `findIndex` which always searched from the start of the path array, causing it to resolve the wrong "children"/"props" segments on recursive calls. Replaced with `indexOf` searching from the current position, and added a null guard for graceful fallback on malformed content.

- Updated dependencies [[`95758a0`](https://github.com/tinacms/tinacms/commit/95758a0ad31ec96aa652f247211a769e82a37cbb)]:
  - @tinacms/bridge@0.2.0
  - @tinacms/search@1.2.14

## 3.7.6

### Patch Changes

- [#6652](https://github.com/tinacms/tinacms/pull/6652) [`3e4dcc7`](https://github.com/tinacms/tinacms/commit/3e4dcc76d5fb89ec900b778cb7e82f3aa3ed6501) Thanks [@kulesy](https://github.com/kulesy)! - Fix HTML code block language tag from 'htmlbars' to 'html'

- [#6770](https://github.com/tinacms/tinacms/pull/6770) [`3da4588`](https://github.com/tinacms/tinacms/commit/3da45887c23da552a4bd994154eeaaf8990065f7) Thanks [@zaidkhatri-dev](https://github.com/zaidkhatri-dev)! - - Improved error handling for file and folder operations: errors are now shown as clear notifications in the UI rather than just logging to the console.
  - Fixed an issue where renaming a document to an already existing filename would silently fail; this now correctly triggers an error alert in the UI.

- [#6761](https://github.com/tinacms/tinacms/pull/6761) [`b37187d`](https://github.com/tinacms/tinacms/commit/b37187d46b6e1a274db7ab79372f02aaa2ef992d) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - 🐛 fix Popover on rich-text fields from being hidden under other content

- [#6746](https://github.com/tinacms/tinacms/pull/6746) [`84ec7ad`](https://github.com/tinacms/tinacms/commit/84ec7adea7a1d8015cf1430fe804886493c5ae21) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - 🧹 Change colour picker from div to button element

- [#6752](https://github.com/tinacms/tinacms/pull/6752) [`28b869a`](https://github.com/tinacms/tinacms/commit/28b869a0d2c9b2a608e1076b6dea24bd3e01ac31) Thanks [@isaaclombardssw](https://github.com/isaaclombardssw)! - feat(tinacms): show content file path on breadcrumb hover

- Updated dependencies [[`38cbec7`](https://github.com/tinacms/tinacms/commit/38cbec7b1b204f395f4e6e97c4bab6edc7296439), [`556a162`](https://github.com/tinacms/tinacms/commit/556a16255df4b48df69c14133ee6530b68dd9131)]:
  - @tinacms/schema-tools@2.7.4
  - @tinacms/search@1.2.13
  - @tinacms/mdx@2.1.4

## 3.7.5

### Patch Changes

- Updated dependencies [[`a85b1c0`](https://github.com/tinacms/tinacms/commit/a85b1c0ff44d8c214be47f89531beaf0e9dc234c)]:
  - @tinacms/schema-tools@2.7.3
  - @tinacms/search@1.2.12
  - @tinacms/mdx@2.1.3

## 3.7.4

### Patch Changes

- [#6410](https://github.com/tinacms/tinacms/pull/6410) [`4672251`](https://github.com/tinacms/tinacms/commit/4672251c813e51f4471f025943008d2dea700aca) Thanks [@TihomirIvanov](https://github.com/TihomirIvanov)! - Updated tinacms dependency mermaid

  Fixes security vulnerabilities
  - Fixes https://github.com/advisories/GHSA-p3vf-v8qc-cwcr
  - Fixes https://github.com/advisories/GHSA-gx9m-whjm-85jf
  - Fixes https://github.com/advisories/GHSA-mmhx-hmjr-r674
  - Fixes https://github.com/advisories/GHSA-m4gq-x24j-jpmf
  - Fixes https://github.com/advisories/GHSA-vhxf-7vqr-mrjg

- [#6708](https://github.com/tinacms/tinacms/pull/6708) [`ca725ac`](https://github.com/tinacms/tinacms/commit/ca725acb42be499c146d76b12982e05a8127f81e) Thanks [@isaaclombardssw](https://github.com/isaaclombardssw)! - Fix rich-text image edit form: the URL field now shows the correct `URL` label and loads the existing image (previously it displayed the raw field path like `body.children[10].props.url` and rendered as an empty upload dropzone). The breadcrumb for the image form also now reads "Image" instead of the full path.

- [#6687](https://github.com/tinacms/tinacms/pull/6687) [`a526f9f`](https://github.com/tinacms/tinacms/commit/a526f9f4c37a0aaefb572c9dcc562d89aa9e5c7e) Thanks [@brookjeynes-ssw](https://github.com/brookjeynes-ssw)! - feat: simplify errors shown to users

- [#6720](https://github.com/tinacms/tinacms/pull/6720) [`b260b5e`](https://github.com/tinacms/tinacms/commit/b260b5ed4beb5d678b9605357b99a8667fddc8de) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - Migrate docs links in shipped package code from raw `tina.io/docs/<path>` URLs to aliased `tina.io/docs/r/<alias>` URLs so the links survive future docs restructuring.

- [#6728](https://github.com/tinacms/tinacms/pull/6728) [`b56dad4`](https://github.com/tinacms/tinacms/commit/b56dad42d2216ac9c8f90f19b78a4951ca97a61f) Thanks [@monsonego](https://github.com/monsonego)! - Fix the radio-group field styling so radio options render with a circular indicator and no longer look disabled when unselected.

- Updated dependencies []:
  - @tinacms/search@1.2.11

## 3.7.3

### Patch Changes

- [#6548](https://github.com/tinacms/tinacms/pull/6548) [`cd262b3`](https://github.com/tinacms/tinacms/commit/cd262b311c218ea4e5b5bb8abbbe54fcff3b8054) Thanks [@isaaclombardssw](https://github.com/isaaclombardssw)! - Add 'displayOnly' field type for display-only form fields

- [#6693](https://github.com/tinacms/tinacms/pull/6693) [`217bfb4`](https://github.com/tinacms/tinacms/commit/217bfb4ff2c1a61fa7b6df3ea460b192b5179bb7) Thanks [@isaaclombardssw](https://github.com/isaaclombardssw)! - Fix sidebar file tree: consolidate duplicate roots from multiple useTina() calls, prevent chevron shrinking on long filenames, add bottom padding for last item visibility

- [#6678](https://github.com/tinacms/tinacms/pull/6678) [`5feb18d`](https://github.com/tinacms/tinacms/commit/5feb18d0d3032bbcd6a5aad678208c0dde19bf81) Thanks [@brookjeynes-ssw](https://github.com/brookjeynes-ssw)! - fix: display editorial workflow modal on deleted branches

- [#6699](https://github.com/tinacms/tinacms/pull/6699) [`32e145d`](https://github.com/tinacms/tinacms/commit/32e145d4859cbc710a222f2a01c55ca7b29a080b) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - 💄 Improve UI of Grid Item in Media Manager

- [#6682](https://github.com/tinacms/tinacms/pull/6682) [`d998884`](https://github.com/tinacms/tinacms/commit/d9988849ad67fb5e9d7e233c1ccca0cb0c031c3e) Thanks [@kulesy](https://github.com/kulesy)! - Fix React Error #31 when inserting image from Media Library with custom MediaStore

- [#6664](https://github.com/tinacms/tinacms/pull/6664) [`c75d871`](https://github.com/tinacms/tinacms/commit/c75d87121224f91dc4e5e2aa8af60b0881b87a5b) Thanks [@18-th](https://github.com/18-th)! - Validate relativePath to reject whitespace and invalid characters

- Updated dependencies [[`cd262b3`](https://github.com/tinacms/tinacms/commit/cd262b311c218ea4e5b5bb8abbbe54fcff3b8054), [`55dae8e`](https://github.com/tinacms/tinacms/commit/55dae8eef898f49f827c00bc72297863d0d69be1)]:
  - @tinacms/schema-tools@2.7.2
  - @tinacms/mdx@2.1.2
  - @tinacms/search@1.2.10

## 3.7.2

### Patch Changes

- [#6400](https://github.com/tinacms/tinacms/pull/6400) [`3569c95`](https://github.com/tinacms/tinacms/commit/3569c95c124138013b36cd30bfef4d0b02f5c57b) Thanks [@kulesy](https://github.com/kulesy)! - Improve branch operation error message clarity

- [#6633](https://github.com/tinacms/tinacms/pull/6633) [`4315d73`](https://github.com/tinacms/tinacms/commit/4315d731e729857713d5f3fc6cdef2b30abd9384) Thanks [@JackDevAU](https://github.com/JackDevAU)! - refactor: make @tinacms/schema-tools the single source of truth

- [#6617](https://github.com/tinacms/tinacms/pull/6617) [`ff1cd6f`](https://github.com/tinacms/tinacms/commit/ff1cd6fb50edc24b34f81166d7dedbfec6d22b32) Thanks [@18-th](https://github.com/18-th)! - Improve error messages when a pull request via editorial workflow fails due to missing Git authoring tokens

- [#6626](https://github.com/tinacms/tinacms/pull/6626) [`d1ad86e`](https://github.com/tinacms/tinacms/commit/d1ad86e204e19bf5bb4811658d40d172635da3af) Thanks [@tiagov8](https://github.com/tiagov8)! - Fix login screen error message and update modal title

- [#6607](https://github.com/tinacms/tinacms/pull/6607) [`e146e92`](https://github.com/tinacms/tinacms/commit/e146e922b40cb5376c7a3adf81b44ad4cf8f1867) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - 🐖 Add Telemetry to new Media Usage dashboard to see how users are interacting with it

- [#6602](https://github.com/tinacms/tinacms/pull/6602) [`246ee27`](https://github.com/tinacms/tinacms/commit/246ee27a8e0b74baf241c6a70a1699013fc59299) Thanks [@griffenedge](https://github.com/griffenedge)! - Reduce the TinaCloud auth modal login image so it appears as a decorative element rather than dominating the modal.

- Updated dependencies [[`4315d73`](https://github.com/tinacms/tinacms/commit/4315d731e729857713d5f3fc6cdef2b30abd9384)]:
  - @tinacms/schema-tools@2.7.1
  - @tinacms/mdx@2.1.1
  - @tinacms/search@1.2.9

## 3.7.1

### Patch Changes

- [#6553](https://github.com/tinacms/tinacms/pull/6553) [`a40f52a`](https://github.com/tinacms/tinacms/commit/a40f52ae01fa2ef059fb983efd22aad42913b351) Thanks [@thomas-sepanosian](https://github.com/thomas-sepanosian)! - 🐛 Fix media usage tracking for files with the same filename in different directories

- [#6544](https://github.com/tinacms/tinacms/pull/6544) [`a7ebbe1`](https://github.com/tinacms/tinacms/commit/a7ebbe18a77b05c567564f8b507f76c2a2bb135e) Thanks [@isaaclombardssw](https://github.com/isaaclombardssw)! - Flipping the referenced files checkbox to off by default, and updating the label.

- [#6558](https://github.com/tinacms/tinacms/pull/6558) [`519a4c2`](https://github.com/tinacms/tinacms/commit/519a4c2ca8a78274fe88549d41adbe52f7c6258b) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - 🐖 Adding Telemetry around usage of slash command in rich-text editor

- [#6546](https://github.com/tinacms/tinacms/pull/6546) [`6e374e5`](https://github.com/tinacms/tinacms/commit/6e374e5975ff240807d59bfd06b3ab22264e91b1) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - 🐛 Fix slash command popup from not being escapable

- [#6564](https://github.com/tinacms/tinacms/pull/6564) [`039e605`](https://github.com/tinacms/tinacms/commit/039e6052a77e4cd0ae1460e33076a0fad1864019) Thanks [@Ben0189](https://github.com/Ben0189)! - "Add react-dnd and react-dnd-html5-backend as explicit dependencies to fix starter template build failures when using Yarn v1"

- [#6560](https://github.com/tinacms/tinacms/pull/6560) [`d1f094b`](https://github.com/tinacms/tinacms/commit/d1f094b2d1a62e9c0580a56b8a788bc0e7a0af98) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - ✨ UI: Added "New" badges to help you quickly identify recently added items

- Updated dependencies []:
  - @tinacms/search@1.2.8

## 3.7.0

### Minor Changes

- [#6508](https://github.com/tinacms/tinacms/pull/6508) [`5a8ec36`](https://github.com/tinacms/tinacms/commit/5a8ec366d35e33bea17740a1f80f81fe152680e3) Thanks [@thomas-sepanosian](https://github.com/thomas-sepanosian)! - Add media usage dashboard through screen functionality

- [#6510](https://github.com/tinacms/tinacms/pull/6510) [`059f480`](https://github.com/tinacms/tinacms/commit/059f480697ae1af813c165df3cc8954443737488) Thanks [@Aibono1225](https://github.com/Aibono1225)! - support highlight feature in rich text editor

  ⚠️ `mark` is now a reserved MDX component name used internally for the highlight feature — custom MDX templates named `mark` will conflict with highlight and produce unexpected behavior.

### Patch Changes

- [#6532](https://github.com/tinacms/tinacms/pull/6532) [`32d0471`](https://github.com/tinacms/tinacms/commit/32d0471356945ed9fa7b4b8b4da0937e1fafcacc) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - 🐛 Resolve z-index issue for floating toolbar and modals

- [#6520](https://github.com/tinacms/tinacms/pull/6520) [`74f12fd`](https://github.com/tinacms/tinacms/commit/74f12fda610711bd76f43c7f6d4dc890427d3b50) Thanks [@griffenedge](https://github.com/griffenedge)! - Add `tabular-nums` styling to the elapsed timer in the editorial workflow branch creation modal to prevent layout shifts as digits change.

- [#6522](https://github.com/tinacms/tinacms/pull/6522) [`7e34861`](https://github.com/tinacms/tinacms/commit/7e34861197af6ec3488277bdfafe8297f51e1c3d) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - 🐛 Fix beforeSubmit for Editorial Workflow Branch Creation flow

- Updated dependencies [[`059f480`](https://github.com/tinacms/tinacms/commit/059f480697ae1af813c165df3cc8954443737488)]:
  - @tinacms/mdx@2.1.0
  - @tinacms/schema-tools@2.7.0
  - @tinacms/search@1.2.7

## 3.6.3

### Patch Changes

- [#6524](https://github.com/tinacms/tinacms/pull/6524) [`3c45642`](https://github.com/tinacms/tinacms/commit/3c45642650e1a9e9fd340c62c9a5372d10f0bee7) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - Fix broken cross-package relative import for posthog in @tinacms/app that caused consumer build failures

## 3.6.2

### Patch Changes

- [#6494](https://github.com/tinacms/tinacms/pull/6494) [`3b44e6a`](https://github.com/tinacms/tinacms/commit/3b44e6ad9bd2ff336aa8147b016de8b9bbb6f90d) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - 🐖 Telemetry - Seeing how many users interact with nav bar buttons (Project Config, User management, support)

- [#6488](https://github.com/tinacms/tinacms/pull/6488) [`35385f1`](https://github.com/tinacms/tinacms/commit/35385f16fe9e4cb386021445c8e1cb817a03dcd3) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - Add PostHog event capture for Media Manager upload and delete actions

- [#6495](https://github.com/tinacms/tinacms/pull/6495) [`0a1049d`](https://github.com/tinacms/tinacms/commit/0a1049d4cc205af64e566cd86a00260a20fc7036) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - 🐖 Telemetry - Adding Telemetry to see when users switch between rich-text and markdown mode in the rich-text editor

- [#6408](https://github.com/tinacms/tinacms/pull/6408) [`960181a`](https://github.com/tinacms/tinacms/commit/960181a4fd351eabdb69d5580a3ca79b0a905fcf) Thanks [@tiagov8](https://github.com/tiagov8)! - 💄 UI - Fix cut-off modal title

- [#6491](https://github.com/tinacms/tinacms/pull/6491) [`7d544d2`](https://github.com/tinacms/tinacms/commit/7d544d22ce17fe616010c6aba63bd43c12725806) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - 💄 Improve GraphQL Schema Mismatch Dialog Message

- [#6487](https://github.com/tinacms/tinacms/pull/6487) [`83ed83f`](https://github.com/tinacms/tinacms/commit/83ed83f27624134feffa0473f02b0f6f3318441b) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - 🐛 Fix showFloatingToolbar config not working by removing plugin correctly

- [#6476](https://github.com/tinacms/tinacms/pull/6476) [`8f08f49`](https://github.com/tinacms/tinacms/commit/8f08f49638edcecaf703681538fa46bbc53df982) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - 🐛 Authentication - Fix Login button stuck in constant spinner state

- [#6496](https://github.com/tinacms/tinacms/pull/6496) [`13e953a`](https://github.com/tinacms/tinacms/commit/13e953a92eebcbfe2a86e12a9161ac6fe52e9236) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - 🔧 Fix missing export

- [#6505](https://github.com/tinacms/tinacms/pull/6505) [`168c283`](https://github.com/tinacms/tinacms/commit/168c283f0f43d601ef5ecec36062463fb5f106bf) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - 🐛 Fixing Media Manager Breadcrumb

- [#6498](https://github.com/tinacms/tinacms/pull/6498) [`c439e75`](https://github.com/tinacms/tinacms/commit/c439e759250e418c47a33eee7c9986d3b89131bf) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - 🐖 Telemetry - View user interactions with saving and resetting forms

- [#6493](https://github.com/tinacms/tinacms/pull/6493) [`9bc4f3c`](https://github.com/tinacms/tinacms/commit/9bc4f3cccb1ab88cfefcc59da7ad228d250f03d3) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - 🐖 Telemetry - See when users open the Event Log Page (eventLogPageViewed event)

## 3.6.1

### Patch Changes

- Updated dependencies []:
  - @tinacms/search@1.2.6

## 3.6.0

### Minor Changes

- [#6447](https://github.com/tinacms/tinacms/pull/6447) [`60510bb`](https://github.com/tinacms/tinacms/commit/60510bbf8d1b78cad901722d4f9003665412d71e) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - ✨ Object Schema - Add openFormOnCreate flag. Allowing users to opt-in to automatically going inside an object form when the field is true

### Patch Changes

- [#6451](https://github.com/tinacms/tinacms/pull/6451) [`f23c2a6`](https://github.com/tinacms/tinacms/commit/f23c2a6742373271531bee46ca3cca8b208c3476) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - Fix inconsistent branch selection modal size between Side Editor and Admin Editor by using tailwind-merge for proper CSS class merging in PopupModal

- [#6458](https://github.com/tinacms/tinacms/pull/6458) [`d782ca2`](https://github.com/tinacms/tinacms/commit/d782ca209ff98ee2143c7fd83f0b793563b6de60) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - 🤖 Fix previewBranch button from opening a tab with an empty string, instead using correct previewUrl variable

- Updated dependencies [[`56d533e`](https://github.com/tinacms/tinacms/commit/56d533e610a520ba66b3e58f3a0dc03487d5d5d7), [`60510bb`](https://github.com/tinacms/tinacms/commit/60510bbf8d1b78cad901722d4f9003665412d71e)]:
  - @tinacms/schema-tools@2.7.0
  - @tinacms/mdx@2.0.7
  - @tinacms/search@1.2.5

## 3.5.1

### Patch Changes

- [#6446](https://github.com/tinacms/tinacms/pull/6446) [`2738749`](https://github.com/tinacms/tinacms/commit/2738749bac08c02214fdf208f96bbcc4906ef442) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - 🐖 PostHog - Add Telemetry around the branch selector to see which elements users are interacting with on the modal

- [#6443](https://github.com/tinacms/tinacms/pull/6443) [`dfb4ce8`](https://github.com/tinacms/tinacms/commit/dfb4ce8da7b82b638337109cc7859125e112a0a9) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - 📊 Telemetry - Add telemetry to CollectionListPage to identify how users are interacting with the page (button clicks, filtering etc)

- Updated dependencies []:
  - @tinacms/search@1.2.4

## 3.5.0

### Minor Changes

- [#6438](https://github.com/tinacms/tinacms/pull/6438) [`f90d47b`](https://github.com/tinacms/tinacms/commit/f90d47b746b000e65324da430aacc8fd623f5065) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - Telemetry - We’ve added anonymous telemetry to help us understand how Tina is used and prioritize improvements in areas where it matters. No personal or sensitive data is collected, and the information cannot be used to identify individual users. Telemetry is used solely to improve performance, stability, and the overall user experience. You can opt-out at any time by disabling telemetry in your Tina config.

  Read more at https://tina.io/telemetry

- [#5957](https://github.com/tinacms/tinacms/pull/5957) [`89aee8a`](https://github.com/tinacms/tinacms/commit/89aee8ae3d6867e5793e4df7ff9c700dfd8a48c9) Thanks [@isaaclombardssw](https://github.com/isaaclombardssw)! - The referenced files menu is being revamped to improve the UX and increase clarity.

### Patch Changes

- [#6373](https://github.com/tinacms/tinacms/pull/6373) [`da837f7`](https://github.com/tinacms/tinacms/commit/da837f7b17f0540cd47025afd2c45140706d595d) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - 🔌 Modernisze Branch Switcher by adding `@tanstack/react-table`
  💄 Replace old BranchSelector with a new BranchSelectorTable component using `react-table`
  🧹 Cleanup duplicate `cn` references + add alias' for tsconfig and vite config

- [#6436](https://github.com/tinacms/tinacms/pull/6436) [`c806e41`](https://github.com/tinacms/tinacms/commit/c806e41232e0204a13539d6236358cb58cbc7692) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - 💄 UI - Remove cursor-pointer from alert

- Updated dependencies [[`f90d47b`](https://github.com/tinacms/tinacms/commit/f90d47b746b000e65324da430aacc8fd623f5065)]:
  - @tinacms/schema-tools@2.6.0
  - @tinacms/search@1.2.3
  - @tinacms/mdx@2.0.6

## 3.4.1

### Patch Changes

- Updated dependencies [[`4eb9252`](https://github.com/tinacms/tinacms/commit/4eb92520249696007556b52f3c48333bdf8ebf4d)]:
  - @tinacms/schema-tools@2.5.0
  - @tinacms/mdx@2.0.5
  - @tinacms/search@1.2.2

## 3.4.0

### Minor Changes

- [#6374](https://github.com/tinacms/tinacms/pull/6374) [`414dc87`](https://github.com/tinacms/tinacms/commit/414dc87ea0e63702d12ec7a3d3e9f4e5527eaa56) Thanks [@Calinator444](https://github.com/Calinator444)! - Added parse field for filename field

### Patch Changes

- [#6379](https://github.com/tinacms/tinacms/pull/6379) [`155654c`](https://github.com/tinacms/tinacms/commit/155654ce515ab68a0483cd7e797e9df0a4157431) Thanks [@kulesy](https://github.com/kulesy)! - Fix branch exists error detection with case-insensitive matching

## 3.3.2

### Patch Changes

- [#6362](https://github.com/tinacms/tinacms/pull/6362) [`6647240`](https://github.com/tinacms/tinacms/commit/6647240db6cfffcf1efb4fa9799e9c039b929389) Thanks [@Calinator444](https://github.com/Calinator444)! - 🐛Bug Fix - Prevent user from editing read only fields when slugify method provided

- Updated dependencies [[`1d4fb88`](https://github.com/tinacms/tinacms/commit/1d4fb88f5dded126cf3c3796e42d26ffb4b62a3a)]:
  - @tinacms/schema-tools@2.4.0
  - @tinacms/mdx@2.0.4
  - @tinacms/search@1.2.1

## 3.3.1

### Patch Changes

- [#6346](https://github.com/tinacms/tinacms/pull/6346) [`3fa216c`](https://github.com/tinacms/tinacms/commit/3fa216c110af6417e6b835c49a275b08981e028b) Thanks [@JackDevAU](https://github.com/JackDevAU)! - Revert "✨ Visual element highlighting between iframe and form (#6211)"

- [#6348](https://github.com/tinacms/tinacms/pull/6348) [`7352c96`](https://github.com/tinacms/tinacms/commit/7352c9660869d413a0f48d3fbb003d4c4c0e3d85) Thanks [@wicksipedia](https://github.com/wicksipedia)! - Branch selector - added ability to filter based off PR number

## 3.3.0

### Minor Changes

- [#6259](https://github.com/tinacms/tinacms/pull/6259) [`6c2c48a`](https://github.com/tinacms/tinacms/commit/6c2c48a9d869cb98e78fc656b986ecc244a5dafd) Thanks [@JackDevAU](https://github.com/JackDevAU)! - Added fuzzy search options + support. This is now set as the new default. Going forward this package will also be used on the TinaCloud side so we don't duplicate code. Search now uses the closest index instead of being exact.

### Patch Changes

- Updated dependencies [[`6c2c48a`](https://github.com/tinacms/tinacms/commit/6c2c48a9d869cb98e78fc656b986ecc244a5dafd)]:
  - @tinacms/search@1.2.0
  - @tinacms/schema-tools@2.3.0
  - @tinacms/mdx@2.0.3

## 3.2.0

### Minor Changes

- [#6286](https://github.com/tinacms/tinacms/pull/6286) [`a63401a`](https://github.com/tinacms/tinacms/commit/a63401a3dd8271258bc6bfb4cc22593c19e94c7d) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - ✨ Half-width property for text fields in TinaCMS Editor

### Patch Changes

- Updated dependencies [[`a63401a`](https://github.com/tinacms/tinacms/commit/a63401a3dd8271258bc6bfb4cc22593c19e94c7d)]:
  - @tinacms/schema-tools@2.2.0
  - @tinacms/mdx@2.0.2
  - @tinacms/search@1.1.9

## 3.1.3

### Patch Changes

- [#6211](https://github.com/tinacms/tinacms/pull/6211) [`790c860`](https://github.com/tinacms/tinacms/commit/790c860ae85c3bdcb7d3c07321ed4032ebbb7b49) Thanks [@Pat-Stuart](https://github.com/Pat-Stuart)! - ✨ Visual element highlighting between iframe and form

- [#6282](https://github.com/tinacms/tinacms/pull/6282) [`60814a3`](https://github.com/tinacms/tinacms/commit/60814a3b56f99843211ef144576109857ad6ba86) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - 💄 ui - increase default size of rich-text editor

- [#6291](https://github.com/tinacms/tinacms/pull/6291) [`b0f55b5`](https://github.com/tinacms/tinacms/commit/b0f55b511426ebf772d9f06645804f2319f9f9a2) Thanks [@brookjeynes-ssw](https://github.com/brookjeynes-ssw)! - fix: update date-fs and related types

- Updated dependencies []:
  - @tinacms/search@1.1.8

## 3.1.2

### Patch Changes

- [#6271](https://github.com/tinacms/tinacms/pull/6271) [`8335218`](https://github.com/tinacms/tinacms/commit/833521832f91c98ff3cb48535eecb3824cb0f7bd) Thanks [@kulesy](https://github.com/kulesy)! - 💄 UI/UX - Update Alerts UI and resolve overflow issue

## 3.1.1

### Patch Changes

- [#6262](https://github.com/tinacms/tinacms/pull/6262) [`3a12a39`](https://github.com/tinacms/tinacms/commit/3a12a392d5a8eb9bba5a5be65d080f24afa08de3) Thanks [@0xharkirat](https://github.com/0xharkirat)! - 🔒 Security: Update Next.js to 14.2.35 to address security vulnerabilities
  - Address CVE-2025-55184 (high): DoS via malicious HTTP request causing server to hang
  - Address CVE-2025-67779 (high): Complete fix for CVE-2025-55184 DoS vulnerability
  - Updated Next.js devDependency from 14.2.10/14.2.24 to 14.2.35
  - See: https://nextjs.org/blog/security-update-2025-12-11

- Updated dependencies []:
  - @tinacms/search@1.1.7

## 3.1.0

### Minor Changes

- [#6233](https://github.com/tinacms/tinacms/pull/6233) [`a125472`](https://github.com/tinacms/tinacms/commit/a125472d3278c140cb416dba5cd1478fb5dfe320) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - ✨ File History Provider

### Patch Changes

- [#6240](https://github.com/tinacms/tinacms/pull/6240) [`998975c`](https://github.com/tinacms/tinacms/commit/998975cc8e3c71489f3ed6cbf9ca0a5a7619c18b) Thanks [@JackDevAU](https://github.com/JackDevAU)! - Fixing node cache path resolutions

- [#6236](https://github.com/tinacms/tinacms/pull/6236) [`3097535`](https://github.com/tinacms/tinacms/commit/3097535275e813db907a592ee96bd8481f0eacc5) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - 🐛 Bug - Fix Toast Blocking Content Underneath

- [#6198](https://github.com/tinacms/tinacms/pull/6198) [`9fb397d`](https://github.com/tinacms/tinacms/commit/9fb397da515468f72b01f5a7cf881187a9c33d6e) Thanks [@Pat-Stuart](https://github.com/Pat-Stuart)! - Branch Selector - Add truncation and tooltip to branch name, adjust max width, add sticky header

- Updated dependencies [[`a125472`](https://github.com/tinacms/tinacms/commit/a125472d3278c140cb416dba5cd1478fb5dfe320)]:
  - @tinacms/schema-tools@2.1.0
  - @tinacms/mdx@2.0.1
  - @tinacms/search@1.1.6

## 3.0.2

### Patch Changes

- [#6216](https://github.com/tinacms/tinacms/pull/6216) [`5c1e891`](https://github.com/tinacms/tinacms/commit/5c1e89181f595d392ad6cb56ca5fc0b6d9e60a23) Thanks [@JackDevAU](https://github.com/JackDevAU)! - - `@tinacms/graphql`: remove scmp dependency, replaced with modern code (now inbuilt)
  - `@tinacms/metrics`: remove isomorphic-fetch dependency, now relies on global fetch
  - `@tinacms/cli`: remove log4js dependency, replaced with custom logger implementation; update chalk to v5 (ESM-only)
  - `@tinacms/scripts`, `create-tina-app`: update chalk to v5 (ESM-only)
  - `next-tinacms-azure`: Buffer to Uint8Array conversion
  - `tinacms`: TypeScript style prop typing

- [#6208](https://github.com/tinacms/tinacms/pull/6208) [`f717193`](https://github.com/tinacms/tinacms/commit/f717193aa4a1d3205df42d120fd1f6192b5e41e5) Thanks [@18-th](https://github.com/18-th)! - `react-color` to `react-colorful` migration

- [#6213](https://github.com/tinacms/tinacms/pull/6213) [`ac59522`](https://github.com/tinacms/tinacms/commit/ac59522053c71c713057c4c2b6ce610617bce85e) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - plate : hyperlink UI fixes for valid urls

- Updated dependencies []:
  - @tinacms/search@1.1.5
  - @tinacms/mdx@2.0.0
  - @tinacms/schema-tools@2.0.0

## 3.0.1

### Patch Changes

- [#6182](https://github.com/tinacms/tinacms/pull/6182) [`50fa9f4`](https://github.com/tinacms/tinacms/commit/50fa9f4bf932a3dc45b88d245e35917efe8d3423) Thanks [@Pat-Stuart](https://github.com/Pat-Stuart)! - UI fix for menu icon in admin panel

- [#6206](https://github.com/tinacms/tinacms/pull/6206) [`428ec7e`](https://github.com/tinacms/tinacms/commit/428ec7eca20603e2cb666d562fd4cc16dda4cbed) Thanks [@copilot-swe-agent](https://github.com/apps/copilot-swe-agent)! - Redirect to collection page after creating content on protected branch

- [#6209](https://github.com/tinacms/tinacms/pull/6209) [`6946476`](https://github.com/tinacms/tinacms/commit/69464767d339a5df3c6c530ece94ef80049e534f) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - media manager - remove directory dupicate name bar

- [#6152](https://github.com/tinacms/tinacms/pull/6152) [`f99bbbc`](https://github.com/tinacms/tinacms/commit/f99bbbc221eead8d714b3791348d415dd8fcd063) Thanks [@kulesy](https://github.com/kulesy)! - Style Alert component with black text and thicker border

## 3.0.0

### Major Changes

- [#5982](https://github.com/tinacms/tinacms/pull/5982) [`2e1535d`](https://github.com/tinacms/tinacms/commit/2e1535dd5495dc390902f2db6ef1f26afb072396) Thanks [@brookjeynes-ssw](https://github.com/brookjeynes-ssw)! - feat: migrate from commonjs to esm

### Minor Changes

- [#6183](https://github.com/tinacms/tinacms/pull/6183) [`ed6025e`](https://github.com/tinacms/tinacms/commit/ed6025ee87ebe051957fc93e987ba8de8b003995) Thanks [@Pat-Stuart](https://github.com/Pat-Stuart)! - Add in ability to disable folder creation in UI per collection

- [#6174](https://github.com/tinacms/tinacms/pull/6174) [`3bf79e1`](https://github.com/tinacms/tinacms/commit/3bf79e19c005dca745a8ddd46546190741b322a5) Thanks [@Calinator444](https://github.com/Calinator444)! - rewrote date time picker

### Patch Changes

- [#6200](https://github.com/tinacms/tinacms/pull/6200) [`bb1ad6a`](https://github.com/tinacms/tinacms/commit/bb1ad6a11d10976074453ed218b178935ec96fd3) Thanks [@copilot-swe-agent](https://github.com/apps/copilot-swe-agent)! - Media Manager - View more images on larger screens with a dynamic grid layout.

- Updated dependencies [[`2e1535d`](https://github.com/tinacms/tinacms/commit/2e1535dd5495dc390902f2db6ef1f26afb072396), [`ed6025e`](https://github.com/tinacms/tinacms/commit/ed6025ee87ebe051957fc93e987ba8de8b003995)]:
  - @tinacms/mdx@2.0.0
  - @tinacms/schema-tools@2.0.0
  - @tinacms/search@1.1.4

## 2.10.1

### Patch Changes

- [#6187](https://github.com/tinacms/tinacms/pull/6187) [`a76fdb6`](https://github.com/tinacms/tinacms/commit/a76fdb639b94cfefa169ebbd184f55d62e4a8a76) Thanks [@18-th](https://github.com/18-th)! - Updated yup to v1 to remove transitive lodash dependency

- [#6184](https://github.com/tinacms/tinacms/pull/6184) [`dd2089d`](https://github.com/tinacms/tinacms/commit/dd2089dbde4a7b1a0116cce096f50a97fdca9d81) Thanks [@Pat-Stuart](https://github.com/Pat-Stuart)! - Adjust styling on markdown dropdown toolbar items

- Updated dependencies [[`a76fdb6`](https://github.com/tinacms/tinacms/commit/a76fdb639b94cfefa169ebbd184f55d62e4a8a76), [`a736baf`](https://github.com/tinacms/tinacms/commit/a736bafe1b20bc1465f8e4a4c0c2281f40dcbf2f)]:
  - @tinacms/schema-tools@1.10.1
  - @tinacms/search@1.1.3
  - @tinacms/mdx@1.8.3

## 2.10.0

### Minor Changes

- [#6142](https://github.com/tinacms/tinacms/pull/6142) [`f2577b9`](https://github.com/tinacms/tinacms/commit/f2577b911a97ecc1c3f53a98ae8218cc33bc9867) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - Folder creation validation with regex

### Patch Changes

- [#6130](https://github.com/tinacms/tinacms/pull/6130) [`3ffa092`](https://github.com/tinacms/tinacms/commit/3ffa0929e4964f17d5ffa05e0d4cbbff5d9ef4d9) Thanks [@Pat-Stuart](https://github.com/Pat-Stuart)! - Branch selector styling adjustments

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

- [#6149](https://github.com/tinacms/tinacms/pull/6149) [`67e1a3d`](https://github.com/tinacms/tinacms/commit/67e1a3d4c52e0acdab0a8dc53956e39f2e3075fa) Thanks [@kulesy](https://github.com/kulesy)! - Clean up default branch name formatting

- [#6094](https://github.com/tinacms/tinacms/pull/6094) [`9fb1402`](https://github.com/tinacms/tinacms/commit/9fb1402491f52d16e763c875ee550f7d879c83c8) Thanks [@iloveitaly](https://github.com/iloveitaly)! - Open admin menu on main dashboard by default

- [#6113](https://github.com/tinacms/tinacms/pull/6113) [`3fa1098`](https://github.com/tinacms/tinacms/commit/3fa109849f552406dd0059041afe0bf09edadb25) Thanks [@Pat-Stuart](https://github.com/Pat-Stuart)! - Add table headings to collections pages

- [#6140](https://github.com/tinacms/tinacms/pull/6140) [`ccab7a5`](https://github.com/tinacms/tinacms/commit/ccab7a5d0fd1f4167e8f72306e9d32e8750ed9bf) Thanks [@kulesy](https://github.com/kulesy)! - fix: add onClick handler to cancel button in create-branch-modal

- [#5822](https://github.com/tinacms/tinacms/pull/5822) [`4b824be`](https://github.com/tinacms/tinacms/commit/4b824be53572f9231753ebd3b5f14fd778fd73d6) Thanks [@copilot-swe-agent](https://github.com/apps/copilot-swe-agent)! - Migrate from react-beautiful-dnd to dnd-kit to fix deprecation error.

- [#6143](https://github.com/tinacms/tinacms/pull/6143) [`d9487bf`](https://github.com/tinacms/tinacms/commit/d9487bff276ba20a84b76944c5a7a333666f4984) Thanks [@Pat-Stuart](https://github.com/Pat-Stuart)! - Centralise styles for collections table

- Updated dependencies [[`f2577b9`](https://github.com/tinacms/tinacms/commit/f2577b911a97ecc1c3f53a98ae8218cc33bc9867), [`38920ce`](https://github.com/tinacms/tinacms/commit/38920ce29a9b63c54b04f39537f19beab62d2c86), [`d1bd1a1`](https://github.com/tinacms/tinacms/commit/d1bd1a1312fa910e237ec06608e7c11830c78346), [`4b824be`](https://github.com/tinacms/tinacms/commit/4b824be53572f9231753ebd3b5f14fd778fd73d6)]:
  - @tinacms/schema-tools@1.10.0
  - @tinacms/mdx@1.8.2
  - @tinacms/search@1.1.2

## 2.9.5

### Patch Changes

- [#6131](https://github.com/tinacms/tinacms/pull/6131) [`d900f4e`](https://github.com/tinacms/tinacms/commit/d900f4e6c6f0a86c94bba5f0925bbaa54eeb90db) Thanks [@kulesy](https://github.com/kulesy)! - Revert Sonner alert notifications

## 2.9.4

### Patch Changes

- [#6124](https://github.com/tinacms/tinacms/pull/6124) [`e1b6d05`](https://github.com/tinacms/tinacms/commit/e1b6d05c6b31c5c0928633064a065ddd331667ca) Thanks [@kulesy](https://github.com/kulesy)! - ✨ Enhance CreateBranchModal - UI improvements and code organization

- [#6126](https://github.com/tinacms/tinacms/pull/6126) [`4ee0dd9`](https://github.com/tinacms/tinacms/commit/4ee0dd95913392b0da12dd5c9344909e5292e911) Thanks [@kulesy](https://github.com/kulesy)! - feat: Integrate Sonner for alert notifications

- [#6103](https://github.com/tinacms/tinacms/pull/6103) [`27e5ca9`](https://github.com/tinacms/tinacms/commit/27e5ca9b18a90f13f92425ebb2628b143d6a81be) Thanks [@Pat-Stuart](https://github.com/Pat-Stuart)! - Refactor collections UI

## 2.9.3

### Patch Changes

- [#6106](https://github.com/tinacms/tinacms/pull/6106) [`9e8bc37`](https://github.com/tinacms/tinacms/commit/9e8bc37402c8aa4d408c38e00d4402d596b0d896) Thanks [@kulesy](https://github.com/kulesy)! - Re-enable conditional checks for branch preview button

- [#6111](https://github.com/tinacms/tinacms/pull/6111) [`0f265aa`](https://github.com/tinacms/tinacms/commit/0f265aadf918ae6f5b789e298fc2c406a6df0b16) Thanks [@kulesy](https://github.com/kulesy)! - Refactor CreateBranchModal text for clarity and conciseness

- [#6107](https://github.com/tinacms/tinacms/pull/6107) [`32bd9b2`](https://github.com/tinacms/tinacms/commit/32bd9b21b54462be3e83b2d3e4b4237a48758bb1) Thanks [@Pat-Stuart](https://github.com/Pat-Stuart)! - Fix for redundant icons in modals

- [#6082](https://github.com/tinacms/tinacms/pull/6082) [`ce1414c`](https://github.com/tinacms/tinacms/commit/ce1414ce1b82e6755a96c9c12949cd469b43e283) Thanks [@JackDevAU](https://github.com/JackDevAU)! - fix: update rich text editor to take up the full width

## 2.9.2

### Patch Changes

- [#6087](https://github.com/tinacms/tinacms/pull/6087) [`1286e87`](https://github.com/tinacms/tinacms/commit/1286e87323694dc819edc56360613dc654f3d3ca) Thanks [@kulesy](https://github.com/kulesy)! - feat: Enhance branch creation modal with improved UI/UX and dropdown button component

- [#6095](https://github.com/tinacms/tinacms/pull/6095) [`4416a28`](https://github.com/tinacms/tinacms/commit/4416a283ac1cfea5e9c4890cd71f2edf3b704344) Thanks [@Pat-Stuart](https://github.com/Pat-Stuart)! - Adding TinaCMS branding to sidebar

- [#6099](https://github.com/tinacms/tinacms/pull/6099) [`6cba118`](https://github.com/tinacms/tinacms/commit/6cba118c90f7c7ab6356c0ef83fca18526e47f8d) Thanks [@kulesy](https://github.com/kulesy)! - Enhance Page component with TinaIcon and layout adjustments

- [#6104](https://github.com/tinacms/tinacms/pull/6104) [`572fb28`](https://github.com/tinacms/tinacms/commit/572fb28236b56db4ede5fe53b177b80323ae7284) Thanks [@kulesy](https://github.com/kulesy)! - Extend alert timeout duration

- [#6102](https://github.com/tinacms/tinacms/pull/6102) [`f224124`](https://github.com/tinacms/tinacms/commit/f224124220811fb44749122d46eb7100af89ee77) Thanks [@Pat-Stuart](https://github.com/Pat-Stuart)! - Add branding into modal header

- [#6098](https://github.com/tinacms/tinacms/pull/6098) [`a2d983e`](https://github.com/tinacms/tinacms/commit/a2d983ed886f66db2c133e902eacaa8d07e88bdb) Thanks [@Pat-Stuart](https://github.com/Pat-Stuart)! - Change from blue accent coloring to orange

- [#6100](https://github.com/tinacms/tinacms/pull/6100) [`bc35474`](https://github.com/tinacms/tinacms/commit/bc354740d0cb359c372ba287974e7e9db3c5119c) Thanks [@kulesy](https://github.com/kulesy)! - Refactor CreateBranchModal styling for improved clarity

## 2.9.1

### Patch Changes

- [#5863](https://github.com/tinacms/tinacms/pull/5863) [`003e348`](https://github.com/tinacms/tinacms/commit/003e348472ddc08eee63d78190038097542b6311) Thanks [@copilot-swe-agent](https://github.com/apps/copilot-swe-agent)! - Fix basePath support for preview images in TinaCMS blocks

- [#6063](https://github.com/tinacms/tinacms/pull/6063) [`5527e8a`](https://github.com/tinacms/tinacms/commit/5527e8ab5821c8613fcfd1b0b8bc6d93291a6d03) Thanks [@brookjeynes-ssw](https://github.com/brookjeynes-ssw)! - feat: move delete icon position
  feat re-organise file edit popup menu

- [#6083](https://github.com/tinacms/tinacms/pull/6083) [`5ffd60e`](https://github.com/tinacms/tinacms/commit/5ffd60e7b07b19cde6fab36a911503276c83715f) Thanks [@Calinator444](https://github.com/Calinator444)! - Fix - Fixed blockquotes (block_quote)
  Deprecated `block_quote` in favor of `blockquote`

- [#6059](https://github.com/tinacms/tinacms/pull/6059) [`b23aa0c`](https://github.com/tinacms/tinacms/commit/b23aa0c5defc51b8f9fe00a59dd87e1d2f8b9f0b) Thanks [@kulesy](https://github.com/kulesy)! - docs: Update references from tina-cloud-starter to tina-nextjs-starter

- [#6055](https://github.com/tinacms/tinacms/pull/6055) [`5d13c0d`](https://github.com/tinacms/tinacms/commit/5d13c0d023373692233c8be2127ae6e3d7d68b47) Thanks [@kulesy](https://github.com/kulesy)! - 🐛 Fix: Decode branch name in protected branch check

## 2.9.0

### Minor Changes

- [#5992](https://github.com/tinacms/tinacms/pull/5992) [`98fbc94`](https://github.com/tinacms/tinacms/commit/98fbc941a07fbc52edafaeb43b49b5ea30ea4172) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - Consistency Fixes for Alerts, Callouts, Badges

### Patch Changes

- [#6014](https://github.com/tinacms/tinacms/pull/6014) [`0bbe080`](https://github.com/tinacms/tinacms/commit/0bbe0804e334238850a4f8f33be5cd123ff68ab3) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - 🐛 Bug - Fix Media Manager Title Overlay
  🐛 Bug - Button Overlap on Collections Menu

- [#5995](https://github.com/tinacms/tinacms/pull/5995) [`ced9076`](https://github.com/tinacms/tinacms/commit/ced9076d25d7177bd8d9ae3c6133d0560366511c) Thanks [@kulesy](https://github.com/kulesy)! - ⚡ Performance - Improve media load performance

## 2.8.3

### Patch Changes

- [#5951](https://github.com/tinacms/tinacms/pull/5951) [`ea917dd`](https://github.com/tinacms/tinacms/commit/ea917dd2840c955d462b66b58009d2a16da39377) Thanks [@tiagov8](https://github.com/tiagov8)! - Auth prompt - added branding

- [#5947](https://github.com/tinacms/tinacms/pull/5947) [`b012b6c`](https://github.com/tinacms/tinacms/commit/b012b6c7fae2674c613fd4c54e1819a86c6d2c3e) Thanks [@wicksipedia](https://github.com/wicksipedia)! - Sidebar - updated tooltips, show editing panel is now orange for visibility/branding

- [#5969](https://github.com/tinacms/tinacms/pull/5969) [`39e5b05`](https://github.com/tinacms/tinacms/commit/39e5b0562af7bca1e2923fc94b7c8119e12a0133) Thanks [@kulesy](https://github.com/kulesy)! - Content manager - Make UTC the default for the DateField

- [#5946](https://github.com/tinacms/tinacms/pull/5946) [`55e018b`](https://github.com/tinacms/tinacms/commit/55e018b9826a540005bbadf8fd51e9bac456d531) Thanks [@wicksipedia](https://github.com/wicksipedia)! - Media manager - improved display of transparent images
  Media manager - grid view now displays filenames

## 2.8.2

### Patch Changes

- [#5909](https://github.com/tinacms/tinacms/pull/5909) [`eaa6ed5`](https://github.com/tinacms/tinacms/commit/eaa6ed551c76349c5849cd1e19a8066ecbbe205c) Thanks [@wicksipedia](https://github.com/wicksipedia)! - feat: added ability to opt out of latest version update check

- [#5766](https://github.com/tinacms/tinacms/pull/5766) [`60a15d5`](https://github.com/tinacms/tinacms/commit/60a15d533b85a0c3f9f483f6f0f0b6824616284b) Thanks [@brookjeynes-ssw](https://github.com/brookjeynes-ssw)! - fix: improve blocks plugin behavior by appending new items instead of inserting them at the start
  feat: Added a new `addItemBehavior` prop for lists/groups, allowing users to choose between `prepend` or `append`

- [#5900](https://github.com/tinacms/tinacms/pull/5900) [`2fb1c4e`](https://github.com/tinacms/tinacms/commit/2fb1c4e79d1cae5ab29c3f93b0867214e193f59c) Thanks [@kulesy](https://github.com/kulesy)! - ✨ Enhanced Editorial Workflow: Improved Branch Selector with Pull Request Creation
  - 🎨 Improved UI step indicators and progress bar
  - 📝 Enhanced alerts with URL parsing
  - 🗂️ Implemented editorial workflow status updates
- Updated dependencies [[`eaa6ed5`](https://github.com/tinacms/tinacms/commit/eaa6ed551c76349c5849cd1e19a8066ecbbe205c)]:
  - @tinacms/schema-tools@1.9.1
  - @tinacms/mdx@1.8.1
  - @tinacms/search@1.1.1

## 2.8.1

### Patch Changes

- [#5842](https://github.com/tinacms/tinacms/pull/5842) [`41359ed`](https://github.com/tinacms/tinacms/commit/41359edaf08def7a5e26969ec114155038c09752) Thanks [@wicksipedia](https://github.com/wicksipedia)! - VersionInfo - fix version info

- [#5853](https://github.com/tinacms/tinacms/pull/5853) [`b20a2c4`](https://github.com/tinacms/tinacms/commit/b20a2c4fd64fa2d06711850db63fb317302ee361) Thanks [@JackDevAU](https://github.com/JackDevAU)! - Fixed a bug that stopped the Admin Sidebar from being able to minimize

- [#5842](https://github.com/tinacms/tinacms/pull/5842) [`41359ed`](https://github.com/tinacms/tinacms/commit/41359edaf08def7a5e26969ec114155038c09752) Thanks [@wicksipedia](https://github.com/wicksipedia)! - Sidebar - fixed version number being reported in UI

## 2.8.0

### Minor Changes

- [#5744](https://github.com/tinacms/tinacms/pull/5744) [`98a61e2`](https://github.com/tinacms/tinacms/commit/98a61e2d263978a7096cc23ac7e94aa0039981be) Thanks [@Ben0189](https://github.com/Ben0189)! - Upgrade Plate editor to v48 beta, integrating latest features and improvements.

### Patch Changes

- Updated dependencies [[`98a61e2`](https://github.com/tinacms/tinacms/commit/98a61e2d263978a7096cc23ac7e94aa0039981be)]:
  - @tinacms/schema-tools@1.9.0
  - @tinacms/search@1.1.0
  - @tinacms/mdx@1.8.0

## 2.7.10

### Patch Changes

- [#5833](https://github.com/tinacms/tinacms/pull/5833) [`5269d65`](https://github.com/tinacms/tinacms/commit/5269d6578d361c55326f39375eaa175707342d51) Thanks [@JackDevAU](https://github.com/JackDevAU)! - 🐛 FIX - Visual Editor Webpack HMR loading issue

- [#5796](https://github.com/tinacms/tinacms/pull/5796) [`3026a2b`](https://github.com/tinacms/tinacms/commit/3026a2b492113a53c036e43d5d85837cea4a6de3) Thanks [@wicksipedia](https://github.com/wicksipedia)! - Sidebar - display a warning if the user isn't on the latest version

- [#5783](https://github.com/tinacms/tinacms/pull/5783) [`28a94a6`](https://github.com/tinacms/tinacms/commit/28a94a602186f48b528b91236007839e5d02a9de) Thanks [@JackDevAU](https://github.com/JackDevAU)! - ✨ Add a `StaticTinaMarkdown` component

## 2.7.9

### Patch Changes

- [#5734](https://github.com/tinacms/tinacms/pull/5734) [`2a3ed6c`](https://github.com/tinacms/tinacms/commit/2a3ed6c3ec3233fd90fd94f3dd3d0243aaad079a) Thanks [@wicksipedia](https://github.com/wicksipedia)! - Collection list - simplified search input design

- [#5715](https://github.com/tinacms/tinacms/pull/5715) [`bc47f93`](https://github.com/tinacms/tinacms/commit/bc47f938431c400714808613f633b05659a87be1) Thanks [@brookjeynes-ssw](https://github.com/brookjeynes-ssw)! - refactor: deprecate git media store

- [#5741](https://github.com/tinacms/tinacms/pull/5741) [`0e9de37`](https://github.com/tinacms/tinacms/commit/0e9de379dab2970206b9b60eb014808662f67287) Thanks [@wicksipedia](https://github.com/wicksipedia)! - CMS admin UI - Refactor Sidebar and Branch Button Components
  Forms header - Adds breadcrumb navigation

- [#5755](https://github.com/tinacms/tinacms/pull/5755) [`468f0ee`](https://github.com/tinacms/tinacms/commit/468f0eefc0a15a9a9a23737d29ea9a5cb5c6aef6) Thanks [@ncn-ssw](https://github.com/ncn-ssw)! - ♻️ Refactor - Use Form.path instead of Form.relativePath, mark FormOptions.relativePath and Form.relativePath as deprecated

- [#5786](https://github.com/tinacms/tinacms/pull/5786) [`e27c017`](https://github.com/tinacms/tinacms/commit/e27c0172005797af93b908152d51b2966c0cf059) Thanks [@wicksipedia](https://github.com/wicksipedia)! - Modifies SlateJson rich text parser to store non-stringified json objects of the rich text content

- [#5784](https://github.com/tinacms/tinacms/pull/5784) [`b25c5f0`](https://github.com/tinacms/tinacms/commit/b25c5f0b0e1d3f37870b780230b41dbc56bef1ab) Thanks [@JackDevAU](https://github.com/JackDevAU)! - - Fixed padding issues in FormLists
  - Fixed Visual Editing's "Edit" button (Reference Fields)

- [#5789](https://github.com/tinacms/tinacms/pull/5789) [`5040a6a`](https://github.com/tinacms/tinacms/commit/5040a6aa24e62166d942c47b61a3f18585caded6) Thanks [@JackDevAU](https://github.com/JackDevAU)! - ✨ Adds click to focus for nested objects

- [#5748](https://github.com/tinacms/tinacms/pull/5748) [`3ba6d78`](https://github.com/tinacms/tinacms/commit/3ba6d78f35f817d55bfc3d12b750e54b7e0d11f2) Thanks [@JackDevAU](https://github.com/JackDevAU)! - ♻️ Improve "Edit in CMS" Button in Admin
  - Now takes you directly to the Document instead of the collection the Document is in
- Updated dependencies [[`e27c017`](https://github.com/tinacms/tinacms/commit/e27c0172005797af93b908152d51b2966c0cf059), [`dbef36f`](https://github.com/tinacms/tinacms/commit/dbef36f594b949024d5525184b6a9e1b9085b759)]:
  - @tinacms/mdx@1.7.0
  - @tinacms/schema-tools@1.8.0
  - @tinacms/search@1.0.46

## 2.7.8

### Patch Changes

- [#5680](https://github.com/tinacms/tinacms/pull/5680) [`5e36123`](https://github.com/tinacms/tinacms/commit/5e361239a372e21dda624d17b4ff274bab23ce90) Thanks [@wicksipedia](https://github.com/wicksipedia)! - Collections - Add folder button is now always visible
  When the collection is using templates, the button will be disabled and a tooltip as to why

- [#5697](https://github.com/tinacms/tinacms/pull/5697) [`856e07a`](https://github.com/tinacms/tinacms/commit/856e07a0b8d742ee78d5eba565623cf081a61534) Thanks [@ncn-ssw](https://github.com/ncn-ssw)! - - ✏️ Rename `CreateBranchModel` to `CreateBranchModal`
  - Add Deprecation no `CreateBranchModel`

- [#5691](https://github.com/tinacms/tinacms/pull/5691) [`4d9c8ab`](https://github.com/tinacms/tinacms/commit/4d9c8abf6badd1bcc833bda432ab22dace4925ae) Thanks [@ncn-ssw](https://github.com/ncn-ssw)! - 🐛 Bug - Fix issue where editorial workflow fails to save from preview when path ends in slash

- [#5668](https://github.com/tinacms/tinacms/pull/5668) [`7346dc9`](https://github.com/tinacms/tinacms/commit/7346dc996fd81ecb395b62f373976512e8224c21) Thanks [@JackDevAU](https://github.com/JackDevAU)! - Allow tel links

- Updated dependencies [[`d689189`](https://github.com/tinacms/tinacms/commit/d68918973d39aabbb9e5e4672a913771f8841734)]:
  - @tinacms/schema-tools@1.7.4
  - @tinacms/mdx@1.6.3
  - @tinacms/search@1.0.45

## 2.7.7

### Patch Changes

- [#5607](https://github.com/tinacms/tinacms/pull/5607) [`1965236`](https://github.com/tinacms/tinacms/commit/19652363784e48b065ec1924a9cd9611c8e79cae) Thanks [@jeffsee55](https://github.com/jeffsee55)! - Specify react and react-dom as peer deps

## 2.7.6

### Patch Changes

- [#5646](https://github.com/tinacms/tinacms/pull/5646) [`65cee5d`](https://github.com/tinacms/tinacms/commit/65cee5d6ae16c7320a4a14f0d9a82dc5f9103e34) Thanks [@wicksipedia](https://github.com/wicksipedia)! - Sidebar | Support link - fixed malformed URL

- Updated dependencies []:
  - @tinacms/search@1.0.44

## 2.7.5

### Patch Changes

- [#5587](https://github.com/tinacms/tinacms/pull/5587) [`921f235`](https://github.com/tinacms/tinacms/commit/921f2356e4615d532d02eefa7103fdb70f83b97a) Thanks [@wicksipedia](https://github.com/wicksipedia)! - TinaCMS sidebar now has a loading indicator when loading content. Also fixed the link for contextual editing that was 404'ing

- [#5602](https://github.com/tinacms/tinacms/pull/5602) [`ab43169`](https://github.com/tinacms/tinacms/commit/ab43169af5a95f31fa27bb0236623a031883a1fd) Thanks [@wicksipedia](https://github.com/wicksipedia)! - fix naming of TinaCloud

- [#5580](https://github.com/tinacms/tinacms/pull/5580) [`b551232`](https://github.com/tinacms/tinacms/commit/b5512326ad0ad9855bc75e2073a3ab2a8ec4c064) Thanks [@wicksipedia](https://github.com/wicksipedia)! - Editorial Workflow - improved create branch modal for non-devs

- [#5560](https://github.com/tinacms/tinacms/pull/5560) [`ea204c9`](https://github.com/tinacms/tinacms/commit/ea204c9045451f3ebea04f503e6158d2016613e4) Thanks [@kldavis4](https://github.com/kldavis4)! - Sorting on fields within templates

- [#5588](https://github.com/tinacms/tinacms/pull/5588) [`fd664d8`](https://github.com/tinacms/tinacms/commit/fd664d8f4e83941ed1b1f234668ab6341a6178f8) Thanks [@JackDevAU](https://github.com/JackDevAU)! - - Fix server-side branch queries by storing the active branch in a cookie and passing it via the x-branch header.
  - Ensure GraphQL playground correctly updates when switching branches.
- Updated dependencies [[`ab43169`](https://github.com/tinacms/tinacms/commit/ab43169af5a95f31fa27bb0236623a031883a1fd)]:
  - @tinacms/schema-tools@1.7.3
  - @tinacms/mdx@1.6.2
  - @tinacms/search@1.0.43

## 2.7.3

### Patch Changes

- [#5572](https://github.com/tinacms/tinacms/pull/5572) [`991db1f`](https://github.com/tinacms/tinacms/commit/991db1f10c1f9cf9211d7e82bd56658cdcce24c7) Thanks [@kldavis4](https://github.com/kldavis4)! - Fix issue with editorial workflow when last branch does not exist resulting in an error

## 2.7.2

### Patch Changes

- [#5526](https://github.com/tinacms/tinacms/pull/5526) [`619e601`](https://github.com/tinacms/tinacms/commit/619e6010d6f95d893e980952bef64f747808c956) Thanks [@qwadrox](https://github.com/qwadrox)! - Rich text editor - fixed inconsistent tooltips in the MDX editor toolbar
  Breaking - `MarkToolbarButton` is no longer exported

- [#5497](https://github.com/tinacms/tinacms/pull/5497) [`602b4d0`](https://github.com/tinacms/tinacms/commit/602b4d07f94de4c10d5bb059a5edc49546a2031c) Thanks [@kldavis4](https://github.com/kldavis4)! - This reimplements references to more thoroughly find deeply nested references and add a reference index to the collection in order to query these deep references. The rename modal is updated to remove the warning about breaking references as well.

- Updated dependencies [[`602b4d0`](https://github.com/tinacms/tinacms/commit/602b4d07f94de4c10d5bb059a5edc49546a2031c)]:
  - @tinacms/schema-tools@1.7.2
  - @tinacms/search@1.0.41
  - @tinacms/mdx@1.6.1

## 2.7.1

### Patch Changes

- [#5517](https://github.com/tinacms/tinacms/pull/5517) [`74513b3`](https://github.com/tinacms/tinacms/commit/74513b357aa27165aa86f7b3218c697c663539e8) Thanks [@kldavis4](https://github.com/kldavis4)! - Fix bug when encoding media manager image urls with special characters

- [#5509](https://github.com/tinacms/tinacms/pull/5509) [`06c1716`](https://github.com/tinacms/tinacms/commit/06c17163b558a96275b0ef66c746b005a6f90d13) Thanks [@Ben0189](https://github.com/Ben0189)! - add auto format for strikethrough

## 2.7.0

### Minor Changes

- [#5504](https://github.com/tinacms/tinacms/pull/5504) [`7541614`](https://github.com/tinacms/tinacms/commit/7541614527a02268ea453b23ce84637f978dcf2d) Thanks [@Ben0189](https://github.com/Ben0189)! - Rich text editor - Add strikethrough support
  - Added a strikethrough button in the rich text editor, allowing users to apply strikethrough formatting.
  - Strikethrough syntax (`~~word~~`) correctly applies in Markdown mode.
  - **Known Issue:** In the rich text editor, typing `~~word~~` does not currently auto-convert to strikethrough. A fix will follow in an upcoming patch.

- [#5503](https://github.com/tinacms/tinacms/pull/5503) [`99bb59f`](https://github.com/tinacms/tinacms/commit/99bb59ff7b9f3cf27a1382b91826eb81831ecb95) Thanks [@JackDevAU](https://github.com/JackDevAU)! - feat: add experimental user form select to the useTina hook

### Patch Changes

- [#5498](https://github.com/tinacms/tinacms/pull/5498) [`3974aa7`](https://github.com/tinacms/tinacms/commit/3974aa759192713140733b99ee0254a1a056e124) Thanks [@kldavis4](https://github.com/kldavis4)! - fix: correctly handle noop renames

- [#5486](https://github.com/tinacms/tinacms/pull/5486) [`d7c5ec1`](https://github.com/tinacms/tinacms/commit/d7c5ec1b174419dcc6ddba3cfb3684dd469da571) Thanks [@JackDevAU](https://github.com/JackDevAU)! - Update dependencies across packages

- Updated dependencies [[`7541614`](https://github.com/tinacms/tinacms/commit/7541614527a02268ea453b23ce84637f978dcf2d), [`d7c5ec1`](https://github.com/tinacms/tinacms/commit/d7c5ec1b174419dcc6ddba3cfb3684dd469da571)]:
  - @tinacms/mdx@1.6.0
  - @tinacms/schema-tools@1.7.1
  - @tinacms/search@1.0.40

## 2.6.4

### Patch Changes

- Updated dependencies []:
  - @tinacms/search@1.0.39

## 2.6.3

### Patch Changes

- [#5475](https://github.com/tinacms/tinacms/pull/5475) [`05ba069`](https://github.com/tinacms/tinacms/commit/05ba0692a7e990fbb671177829562869d517e7c1) Thanks [@JackDevAU](https://github.com/JackDevAU)! - Remove the console.log for failing to encode a url

- [#5474](https://github.com/tinacms/tinacms/pull/5474) [`42daaf7`](https://github.com/tinacms/tinacms/commit/42daaf7af125da265d2c5998168e9c7345dc0a59) Thanks [@wicksipedia](https://github.com/wicksipedia)! - Reference dropdown - make it consume all the width of the sidebar

- [#5447](https://github.com/tinacms/tinacms/pull/5447) [`bc986dd`](https://github.com/tinacms/tinacms/commit/bc986dd48f9a7da264281b55926ec51ce1068bb7) Thanks [@kldavis4](https://github.com/kldavis4)! - Fix issue where browser was being closed when adding an embed in the rich text editor

- [#5448](https://github.com/tinacms/tinacms/pull/5448) [`3af2354`](https://github.com/tinacms/tinacms/commit/3af23542b984c10e138d0cf10a165d50b99bb0e9) Thanks [@kldavis4](https://github.com/kldavis4)! - Encode urls in media manager to prevent unsafe characters from breaking images

## 2.6.2

### Patch Changes

- Updated dependencies []:
  - @tinacms/search@1.0.38

## 2.6.1

### Patch Changes

- [#5436](https://github.com/tinacms/tinacms/pull/5436) [`61c45f4`](https://github.com/tinacms/tinacms/commit/61c45f49a2abe82336b661dedbbe2a15d0f3da05) Thanks [@ncn-ssw](https://github.com/ncn-ssw)! - 🐛 Bug - Fixes race condition in the request cache

## 2.6.0

### Minor Changes

- [#5388](https://github.com/tinacms/tinacms/pull/5388) [`92b683b`](https://github.com/tinacms/tinacms/commit/92b683bd3d73b47271eee5b8ff648ed4dcde51e3) Thanks [@JackDevAU](https://github.com/JackDevAU)! - ✨ Adds new `overrides` prop to rich text fields. `toolbarOverride` is now deprecated in favor of `overrides.toolbar`.

### Patch Changes

- [#5410](https://github.com/tinacms/tinacms/pull/5410) [`9931d5a`](https://github.com/tinacms/tinacms/commit/9931d5a0d7e5e9e5165170047cf5653041bddd7a) Thanks [@kldavis4](https://github.com/kldavis4)! - Allow bare hash strings to be inserted as urls

- [#5404](https://github.com/tinacms/tinacms/pull/5404) [`4aadf3e`](https://github.com/tinacms/tinacms/commit/4aadf3ee0b5e7ba6614baee9507a3b51abc92053) Thanks [@Ben0189](https://github.com/Ben0189)! - replace HOC from react-onclickoutside to hook from react-use

- [#5408](https://github.com/tinacms/tinacms/pull/5408) [`877699d`](https://github.com/tinacms/tinacms/commit/877699d08b3e2c2470742a3acf25d02a95e440b3) Thanks [@Ben0189](https://github.com/Ben0189)! - Fixes for React 19 support
  - Change react-use import statements to default import method
  - Fixed deprecated API from headless UI in the experimental example
- Updated dependencies [[`92b683b`](https://github.com/tinacms/tinacms/commit/92b683bd3d73b47271eee5b8ff648ed4dcde51e3), [`82b0039`](https://github.com/tinacms/tinacms/commit/82b00393da8bbcc2cf357fbbb546904f07e8d89c)]:
  - @tinacms/schema-tools@1.7.0
  - @tinacms/mdx@1.5.4
  - @tinacms/search@1.0.37

## 2.5.2

### Patch Changes

- [#5352](https://github.com/tinacms/tinacms/pull/5352) [`b54b303`](https://github.com/tinacms/tinacms/commit/b54b303a8290528230dc83d8fb1b7535df7199f6) Thanks [@shuaixr](https://github.com/shuaixr)! - Fixes an issue where setting empty values in `NumberInput` and `DateField` would throw errors. (https://github.com/tinacms/tinacms/issues/2445)

- [#5351](https://github.com/tinacms/tinacms/pull/5351) [`0345852`](https://github.com/tinacms/tinacms/commit/0345852e3a7568b61a1417cd037715ab0d0dca01) Thanks [@JackDevAU](https://github.com/JackDevAU)! - Removes `fetch-ponyfill` dependency and use native fetch (node18+)

- Updated dependencies [[`c45ac5d`](https://github.com/tinacms/tinacms/commit/c45ac5d9c7219593cde63e0cc6fbf945480884f7)]:
  - @tinacms/schema-tools@1.6.9
  - @tinacms/mdx@1.5.3
  - @tinacms/search@1.0.36

## 2.5.1

### Patch Changes

- [#5284](https://github.com/tinacms/tinacms/pull/5284) [`bbfd415`](https://github.com/tinacms/tinacms/commit/bbfd415762a8b2c62b7653b497b94d67aaa8501a) Thanks [@Nopik](https://github.com/Nopik)! - Export MediaStoreClass interface

- [#5325](https://github.com/tinacms/tinacms/pull/5325) [`83a25cf`](https://github.com/tinacms/tinacms/commit/83a25cf61b736e1867d37bee37f7514d349e4427) Thanks [@JackDevAU](https://github.com/JackDevAU)! - Fix descriptions showing [Object, Object]

## 2.5.0

### Minor Changes

- [#5218](https://github.com/tinacms/tinacms/pull/5218) [`03bb823`](https://github.com/tinacms/tinacms/commit/03bb8237df87dab9da503818b839d44209263a48) Thanks [@kldavis4](https://github.com/kldavis4)! - Adds referential integrity for renaming and deleting referenced documents.

  When a document is renamed, any documents which reference the document will be updated with the new document name. When a document is deleted, the user will be warned and any references to the document will be deleted.

### Patch Changes

- [#5262](https://github.com/tinacms/tinacms/pull/5262) [`60fb710`](https://github.com/tinacms/tinacms/commit/60fb710addd539860eb7ba39196e02f3bb5f08c1) Thanks [@JackDevAU](https://github.com/JackDevAU)! - Fixes a styling issue where the delete Block Icon was invisible when using Safari (Browser)

- [#5267](https://github.com/tinacms/tinacms/pull/5267) [`f3aa146`](https://github.com/tinacms/tinacms/commit/f3aa1465423101520bd05939249228c8d8b2a0df) Thanks [@Ben0189](https://github.com/Ben0189)! - update packages jsonpath-plus and happy-dom

- Updated dependencies [[`f90ef4d`](https://github.com/tinacms/tinacms/commit/f90ef4d92ae7b21c8c610d14af9510354a3969c6), [`ac2003f`](https://github.com/tinacms/tinacms/commit/ac2003f87381de36c417d69fdb59485dc96f334a), [`03bb823`](https://github.com/tinacms/tinacms/commit/03bb8237df87dab9da503818b839d44209263a48)]:
  - @tinacms/mdx@1.5.2
  - @tinacms/schema-tools@1.6.8
  - @tinacms/search@1.0.35

## 2.4.0

### Minor Changes

- [#5246](https://github.com/tinacms/tinacms/pull/5246) [`bc59a81`](https://github.com/tinacms/tinacms/commit/bc59a819e1e68e48de027c4fac72551ca109185d) Thanks [@wicksipedia](https://github.com/wicksipedia)! - Adds html formatting support for field descriptions
  Note: wrapFieldWithError has been marked as deprecated

### Patch Changes

- [#5228](https://github.com/tinacms/tinacms/pull/5228) [`9bb408f`](https://github.com/tinacms/tinacms/commit/9bb408f1c45ecb1fd8e39faac652c4b342f74967) Thanks [@JackDevAU](https://github.com/JackDevAU)! - 🐛 fix r.join error when building pages

- [#5216](https://github.com/tinacms/tinacms/pull/5216) [`bbf2f81`](https://github.com/tinacms/tinacms/commit/bbf2f81143eb400faf8aa4dff33b8a58fa5059c8) Thanks [@Ben0189](https://github.com/Ben0189)! - - Adjust Save button position and size on iPad
  - Button size has been reduced as per feedback from @bettybondoc to improve the UI experience
- Updated dependencies [[`0daf0b6`](https://github.com/tinacms/tinacms/commit/0daf0b687b36614a1fdf904b1d5125e4c63e81a9)]:
  - @tinacms/schema-tools@1.6.7
  - @tinacms/search@1.0.34
  - @tinacms/mdx@1.5.1

## 2.3.0

### Minor Changes

- [#5098](https://github.com/tinacms/tinacms/pull/5098) [`c5dad82`](https://github.com/tinacms/tinacms/commit/c5dad82a3f1fc4f7686f1503a7894dfacffa8c36) Thanks [@Jord-Gui](https://github.com/Jord-Gui)! - Add table plugin to rich-text-editor

### Patch Changes

- [#4825](https://github.com/tinacms/tinacms/pull/4825) [`ecea7ac`](https://github.com/tinacms/tinacms/commit/ecea7ac5e1c087954eaaf873df3a563ca08f3e47) Thanks [@JackDevAU](https://github.com/JackDevAU)! - ✨ Add Mermaid Support to Rich Text Field (Plate)
  🐛 Fix tooltip rendering behind TinaCMS app

- [#5205](https://github.com/tinacms/tinacms/pull/5205) [`eb519f2`](https://github.com/tinacms/tinacms/commit/eb519f27a4c0fe1b05c361db2c1fe2337e6c4e12) Thanks [@Jord-Gui](https://github.com/Jord-Gui)! - Add Mermaid to unsupported table cell formats

- [#5204](https://github.com/tinacms/tinacms/pull/5204) [`00f6525`](https://github.com/tinacms/tinacms/commit/00f6525871c7c6bd40091424337df72c7bfcf783) Thanks [@JackDevAU](https://github.com/JackDevAU)! - lock mermaid to 9.4.0 to allow cjs

- Updated dependencies [[`c5dad82`](https://github.com/tinacms/tinacms/commit/c5dad82a3f1fc4f7686f1503a7894dfacffa8c36), [`ecea7ac`](https://github.com/tinacms/tinacms/commit/ecea7ac5e1c087954eaaf873df3a563ca08f3e47)]:
  - @tinacms/mdx@1.5.0
  - @tinacms/schema-tools@1.6.6
  - @tinacms/search@1.0.33

## 2.2.9

### Patch Changes

- [#4780](https://github.com/tinacms/tinacms/pull/4780) [`31513bb`](https://github.com/tinacms/tinacms/commit/31513bb473cd1d349a3711ef7c5075cf9d03f121) Thanks [@Ben0189](https://github.com/Ben0189)! - improve reference field selector filter and simplyfy schema needed to be written by user

- [#4991](https://github.com/tinacms/tinacms/pull/4991) [`3b2aba8`](https://github.com/tinacms/tinacms/commit/3b2aba80ac14a512592f67a04f9e1792667db9dd) Thanks [@ncn-ssw](https://github.com/ncn-ssw)! - - Correct 'window' variable definition test

- Updated dependencies [[`31513bb`](https://github.com/tinacms/tinacms/commit/31513bb473cd1d349a3711ef7c5075cf9d03f121)]:
  - @tinacms/schema-tools@1.6.5
  - @tinacms/mdx@1.4.5
  - @tinacms/search@1.0.32

## 2.2.8

### Patch Changes

- [#4843](https://github.com/tinacms/tinacms/pull/4843) [`4753c9b`](https://github.com/tinacms/tinacms/commit/4753c9b53854d19212229f985bc445b2794fad9a) Thanks [@JackDevAU](https://github.com/JackDevAU)! - ⬆️ Update Minor & Patch Dependencies Versions

- Updated dependencies [[`4753c9b`](https://github.com/tinacms/tinacms/commit/4753c9b53854d19212229f985bc445b2794fad9a)]:
  - @tinacms/mdx@1.4.4
  - @tinacms/schema-tools@1.6.4
  - @tinacms/search@1.0.31

## 2.2.7

### Patch Changes

- [#4840](https://github.com/tinacms/tinacms/pull/4840) [`113f4db`](https://github.com/tinacms/tinacms/commit/113f4db4b5d5b7d4b95d612eca56f815f41b4f8c) Thanks [@JackDevAU](https://github.com/JackDevAU)! - Attempt to fix `fs` not found issue

- [#4826](https://github.com/tinacms/tinacms/pull/4826) [`f0994c8`](https://github.com/tinacms/tinacms/commit/f0994c8f49122cd9d784bf47171715c529d2528f) Thanks [@JackDevAU](https://github.com/JackDevAU)! - ♻️ Add index to key

## 2.2.6

### Patch Changes

- [#4815](https://github.com/tinacms/tinacms/pull/4815) [`b64b046`](https://github.com/tinacms/tinacms/commit/b64b046dc67ae948513057f855b156ce0cf250d8) Thanks [@wicksipedia](https://github.com/wicksipedia)! - Rich text editor | embed dropdown - added filtering and scroll support
  Sidebar - added version number

- [#4832](https://github.com/tinacms/tinacms/pull/4832) [`6cd3596`](https://github.com/tinacms/tinacms/commit/6cd35967ab0d34851be44199bc9821b128fcfc75) Thanks [@wicksipedia](https://github.com/wicksipedia)! - Adds config options to allow users to customize position + description of filename fields

- [#4818](https://github.com/tinacms/tinacms/pull/4818) [`96bdcb7`](https://github.com/tinacms/tinacms/commit/96bdcb79b30e96056c7b19614be260a6c3ef00da) Thanks [@JackDevAU](https://github.com/JackDevAU)! - lock headlessui to version 2.1.8

- [#4803](https://github.com/tinacms/tinacms/pull/4803) [`a6a7735`](https://github.com/tinacms/tinacms/commit/a6a77351b97589c60de69445a9eb2ea57beb4343) Thanks [@kldavis4](https://github.com/kldavis4)! - Fix module not found `tinacms/dist/cache` error at runtime due to broken webpack bundling

- Updated dependencies [[`6cd3596`](https://github.com/tinacms/tinacms/commit/6cd35967ab0d34851be44199bc9821b128fcfc75), [`d08053e`](https://github.com/tinacms/tinacms/commit/d08053e758b6910afa8ab8952a40984921cccbc4)]:
  - @tinacms/schema-tools@1.6.3
  - @tinacms/mdx@1.4.3
  - @tinacms/search@1.0.30

## 2.2.5

### Patch Changes

- cf1530d: Rich text editor - add h6 support
- 2762994: Fix node 22 issues with better-sqlite3. Updates sqlite-level
- ba5f7a3: ⬆️ Update @headlessui/react from v1 to v2
- Updated dependencies [2762994]
- Updated dependencies [ba5f7a3]
  - @tinacms/search@1.0.29

## 2.2.4

### Patch Changes

- 75cf194: enable / in search for reference field selection component
- 198c280: Media Manager: Update Tina media manager to report any errors that occur during asset upload / delete operations

## 2.2.3

### Patch Changes

- 367faed: fix reference field search

## 2.2.2

### Patch Changes

- 6ccda6c: ⚗️ Experimental - added reference field filter
  Note: this will be deprecated in the near future for a more robust soution
- 33eaa81: Minor code refactor in reference field selector
- f59d67b: Media Manager - Make active item disappear on navigation and refresh
- daeeebf: Fix issue where clicking Search in the admin UI resulted in a redirect instead of loading the search results
- 27bfe84: CLI - Adds client caching and cli flag to disable: --no-client-build-cache
- Updated dependencies [6ccda6c]
- Updated dependencies [33eaa81]
  - @tinacms/schema-tools@1.6.2
  - @tinacms/mdx@1.4.2
  - @tinacms/search@1.0.28

## 2.2.1

### Patch Changes

- ae03e8e: Implementation for custom reference field selector
- 4c9f221: Fix alt tags in TinaMarkdown
- Updated dependencies [ae03e8e]
  - @tinacms/schema-tools@1.6.1
  - @tinacms/mdx@1.4.1
  - @tinacms/search@1.0.27

## 2.2.0

### Minor Changes

- 324950a: Updates Plate Editor to latest version 36.
  - Upgrades all remaining packages `Typescript` to version `^5`
  - Adds Shadcn/ui styles/colours to our `tinatailwind` config (`packages/@tinacms/cli/src/next/vite/tailwind.ts`)
  - Replaces some `lodash` deps with either the specific function i.e. `lodash.set` or implements them in a utility file
  - Updates and removes old version of plate (`plate-headless`) for latest version `^36`
  - Starts removing and cleaning up some of the old Plate code.

- ceb0c07: Add infinite scroll to the media manager

### Patch Changes

- f378f11: Add filepath to collection items
- Updated dependencies [324950a]
  - @tinacms/schema-tools@1.6.0
  - @tinacms/mdx@1.4.0
  - @tinacms/search@1.0.26

## 2.1.1

### Patch Changes

- c6e9afb: fix reference field selector styling
- d9b23fc: Improve reference field selector
- 1c69338: fix reference field search and styling
- a1a767d: add icon to reference selector
  - @tinacms/search@1.0.25

## 2.1.0

### Minor Changes

- cb83dc2: add `toolbarOverride` option to `rich-text` fields

### Patch Changes

- 1b3584c: Add cloudinary supported files to the default media upload types
- Updated dependencies [cb83dc2]
  - @tinacms/schema-tools@1.5.0
  - @tinacms/mdx@1.3.29
  - @tinacms/search@1.0.24

## 2.0.0

### Major Changes

- 957fa26: Removed deprecated useTina hook
  This was deprecated as part of the v1 release and shouldn't have been in use by anyone

### Patch Changes

- e58b951: update vulnerable packages so npm audit does not complain
- 957fa26: update to React 18
- 9076d09: update next js version from 12 to 14 in tinacms packages
- Updated dependencies [f567fc8]
- Updated dependencies [e58b951]
- Updated dependencies [957fa26]
- Updated dependencies [9076d09]
  - @tinacms/mdx@1.3.28
  - @tinacms/schema-tools@1.4.19
  - @tinacms/search@1.0.23

## 1.6.7

### Patch Changes

- 82ab066: upgrade vulnerable packages in example project, test project and peer dependency packages

## 1.6.6

### Patch Changes

- a9b461c: updated 'file has changes' indicator ui
- 3034430: Make padding between collection list page and singular pages consistent. Ensure navigation bar padding does not overlap with the burger icon on collection singular pages
- 171f5a5: Fix collections body not working with smaller screens
- fd216f3: updated TinaCloud auth modal text
- d004af2: improve error message by adding emoji
- 20f972a: Fix collections header styling for smaller screens
- 2a36b65: Remove unnecessary usage of @react-hook/window-size
- f26b40d: Allow customization of accepted media types in media manager
- Updated dependencies [f26b40d]
  - @tinacms/schema-tools@1.4.18
  - @tinacms/mdx@1.3.27
  - @tinacms/search@1.0.22

## 1.6.5

### Patch Changes

- 04f0bf3: CMS - Fix broken link in error message of CMS startup. Broken link was replaced by https://tina.io/docs/tina-cloud/overview
- 0503072: update ts, remove rimraf, fix types
- 1104006: Update tailwind to v3.4.4 + fix media manager height overflow on mobile screens
- Updated dependencies [0503072]
- Updated dependencies [dffa355]
  - @tinacms/mdx@1.3.26
  - @tinacms/schema-tools@1.4.17
  - @tinacms/search@1.0.21
  - @tinacms/sharedctx@1.0.3

## 1.6.4

### Patch Changes

- 2e3393ef5: Implement Create folder feature for tinacms.
- Updated dependencies [2e3393ef5]
  - @tinacms/schema-tools@1.4.16
  - @tinacms/mdx@1.3.25
  - @tinacms/search@1.0.20
  - @tinacms/sharedctx@1.0.2

## 1.6.3

### Patch Changes

- 66f7e2074: Cleanup
- b3ad50a62: Fix issue where rich-text nested inside JSX objects wasn't being parsed/stringified properly.
- Updated dependencies [b3ad50a62]
  - @tinacms/mdx@1.3.24
  - @tinacms/search@1.0.19

## 1.6.2

### Patch Changes

- 141e78c04: Fix for issue where content creation UI on mobile is stretched beyond the screen size by changing the style from flex-1 to w-full and then adding dynamic top padding so it doesn't conflict with hamburger menu

## 1.6.1

### Patch Changes

- 216cfff0c: Add fetch options to generated client

## 1.6.0

### Minor Changes

- c8ceba4d8: Fixes an issue where it was impossible to navigate to nested fields (e.g. object fields or list items) when editing the values for a rich-text template when that template was configured to be inline: true

## 1.5.30

### Patch Changes

- 04704e3dc: Fix incorrect call to isAuthenticated

## 1.5.29

### Patch Changes

- @tinacms/search@1.0.18

## 1.5.28

### Patch Changes

- @tinacms/search@1.0.17

## 1.5.27

### Patch Changes

- 4202c1028: Add support link in sidebar
- 64f8fa038: This extends the existing `LoginStrategy` type to include a new `LoginScreen` option. A `getLoginScreen` function can be set on the AuthProvider to display a custom login screen, rather than showing the modal popups and forcing a redirect or displaying the default username and password form. This will hopefully simplify the process of creating custom auth providers and handling user authentication when self-hosting.
- 548fe6d96: Fixes https://github.com/tinacms/tinacms/issues/4356
- 50b20f809: Fix issue where the link form would not render.
- Updated dependencies [64f8fa038]
  - @tinacms/schema-tools@1.4.15
  - @tinacms/search@1.0.16
  - @tinacms/mdx@1.3.23

## 1.5.26

### Patch Changes

- 9e1a22a53: Fix media store auth functions

## 1.5.25

### Patch Changes

- @tinacms/search@1.0.15

## 1.5.24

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
  - @tinacms/mdx@1.3.22
  - @tinacms/search@1.0.14
  - @tinacms/sharedctx@1.0.2

## 1.5.23

### Patch Changes

- 131b4dc55: Fix button styling issue when using Firefox
- 93bfc804a: Fix issue where \_template value was provided when creating a document from the editorial workflow
- 1fc2c4a99: Fix media manager to pass back error when upload_url fails due to existing file
- 693cf5bd6: Improve types for tables, add support for column alignment
- afd1c7c97: Fix issue where Saved Changes indicator is not updated after a successful submit on a form
- a937aabf0: Add support for build.basePath to be an environment variable
- 661239b2a: update final form to fix peer deps issues
- 630ab9436: No longer treat user touch event as pending change for rich-text fields
- Updated dependencies [693cf5bd6]
  - @tinacms/mdx@1.3.21
  - @tinacms/search@1.0.13

## 1.5.22

### Patch Changes

- b6fbab887: Add support for basic markdown tables.

  ### Usage

  ```ts
  // tina/config.ts
  import `tinaTableTemplate` from `tinacms`

  // add it to the rich-text template
    {
      type: 'rich-text',
      label: 'Body',
      name: '_body',
      templates: [
        tinaTableTemplate
      ///
  ```

  Customize the `th` and `td` fields in the `<TinaMarkdown>` component:

  ```tsx
  <TinaMarkdown
    content={props.body}
    components={{
      th: (props) => <th className="bg-gray-100 font-bold" {...props} />,
      td: (props) => <td className="bg-gray-100" {...props} />,
    }}
  />
  ```

  To control the rendering for `

- 4ae43fdde: UX improvements for editor link plugin
- aec44a7dc: Allow backend/client to include partial queries
- Updated dependencies [b6fbab887]
- Updated dependencies [939147364]
- Updated dependencies [6861b5e01]
- Updated dependencies [aec44a7dc]
  - @tinacms/mdx@1.3.20
  - @tinacms/search@1.0.12
  - @tinacms/schema-tools@1.4.13

## 1.5.21

### Patch Changes

- 177002715: Fix/media thumbnail
- e69a3ef81: fix: Fix active form on nested group when value is empty
- c925786ef: Fix issue with undo/redo in rich-text editor
- 9f01550dd: Fix issue where deeply nested mdx fields were not picking up the correct template"
  - @tinacms/search@1.0.11

## 1.5.20

### Patch Changes

- 7e4de0b2a: Improvements to error handling with auth
- 1144af060: Improve error messaging when onPut / onDelete hooks throw errors
- Updated dependencies [7e4de0b2a]
- Updated dependencies [099bf5646]
- Updated dependencies [c92de7b1d]
  - @tinacms/schema-tools@1.4.12
  - @tinacms/search@1.0.10

## 1.5.19

### Patch Changes

- 1563ce5b2: Update the router function to work asynchronously. This means that a user can now fetch data or perform other async operations in the router function.

  Example:

  ```ts
   router: async ({ document }) => {
    const res = await client.queries.post({
      relativePath: document._sys.relativePath,
    })
    return `/posts/${res.data.slug}`
  },
  ```

- e83ba8855: Update generated client to work in an edge runtime
- Updated dependencies [1563ce5b2]
  - @tinacms/schema-tools@1.4.11
  - @tinacms/search@1.0.9

## 1.5.18

### Patch Changes

- 9c27087fb: Show filter/search inputs on collections with templates instead of fields
- 65d0a701f: Show search input even when collection contains only non-filterable fields
- 133e97d5b: Update the before submit types to not pass the finalForm form since it is contained in the TinaForm
- f02b4368b: Adds a second parameter to the slugify function that passes the current collection and template.
- 37cf8bd40: Updated so a user can add an absolute path to the filename

  Before all files where created reletive to the users current folder and we gave an error if the filename started with a `/`.

  Now we check if the filename starts with a `/` and if it does we use that as the absolute path to the file.

  Demo: https://www.loom.com/share/5256114d1ce648eda69881e33f8f6bd4?sid=3eafb588-c4da-49eb-ace2-d6b02313e14c

- ad22e0950: Consolidate tailwind usage
- 8db979b9f: Add support for "static" setting in Tina media, which preprocesses the available media files and disables uploads and deletions of media from the CMS.
- 7991e097e: Add a `beforeSubmit` hook function on a collection.ui. This give users the ability to run a function before the form is submitted.

  If the function returns values those values will be used will be submitted instead of the form values.

  If the function returns a falsy value the original form values will be submitted.

  ### Example

  ```js
  // tina/config.{ts.js}

  export default defineConfig({
    schema: {
      collections: [
        {
          ui: {
            // Example of beforeSubmit
            beforeSubmit: async ({ values }) => {
              return {
                ...values,
                lastUpdated: new Date().toISOString(),
              };
            },
            //...
          },
          //...
        },
        //...
      ],
    },
    //...
  });
  ```

- 30c7eac58: Do not show TinaCloud link when self hosting
- 121bd9fc4: Absorb @tinacms/toolkit into tinacms

  fix: Use clean page-sizes on media manager (to make pagination more obvious)

  Fix issue with uploading media in a folder with TinaCloud

- Updated dependencies [133e97d5b]
- Updated dependencies [f02b4368b]
- Updated dependencies [7991e097e]
  - @tinacms/schema-tools@1.4.10
  - @tinacms/search@1.0.8
  - @tinacms/sharedctx@1.0.2

## 1.5.17

### Patch Changes

- bc812441b: Use .mjs extension for ES modules
- Updated dependencies [bc812441b]
  - @tinacms/schema-tools@1.4.9
  - @tinacms/sharedctx@1.0.2
  - @tinacms/toolkit@1.7.13
  - @tinacms/search@1.0.7

## 1.5.16

### Patch Changes

- 1889422b0: Fix issue where deeply nested rich-text fields weren't selectable
- Updated dependencies [1889422b0]
- Updated dependencies [ad6a166a6]
  - @tinacms/toolkit@1.7.12
  - @tinacms/search@1.0.6

## 1.5.15

### Patch Changes

- Updated dependencies [019920a35]
  - @tinacms/schema-tools@1.4.8
  - @tinacms/search@1.0.5
  - @tinacms/toolkit@1.7.11

## 1.5.14

### Patch Changes

- f1e8828c8: fix: resort prop overrides to allow for style & className merging of list items
- 304e23318: - Update pull request title to include the branch name
  - Slugify brach name when typing in the title
- Updated dependencies [f1e8828c8]
- Updated dependencies [304e23318]
- Updated dependencies [a5d986477]
  - @tinacms/toolkit@1.7.10

## 1.5.13

### Patch Changes

- 495108725: Disable TinaCloud specific calls when using custom content api
- b0eba5d49: Upgrade prism react renderer, allow for theming
- Updated dependencies [d73d03f8f]
- Updated dependencies [745e30708]
- Updated dependencies [495108725]
- Updated dependencies [7d6e6ff3d]
- Updated dependencies [808d5cc6c]
  - @tinacms/toolkit@1.7.9
  - @tinacms/search@1.0.4

## 1.5.12

### Patch Changes

- Updated dependencies [f6efd498e]
  - @tinacms/toolkit@1.7.8

## 1.5.11

### Patch Changes

- c7fa6ddc0: Add dev-tools export to make it easy to see Tina data when building a page
- 6e192cc38: Improve type signature for tinaField so potentially null fields don't show a Typescript error
- 5aaae9902: Clear the search state when switching between collections
- Updated dependencies [fe13b4ed9]
- Updated dependencies [812df6ace]
- Updated dependencies [8710dec4b]
  - @tinacms/schema-tools@1.4.7
  - @tinacms/search@1.0.3
  - @tinacms/toolkit@1.7.7

## 1.5.10

### Patch Changes

- Updated dependencies [ee9acb5e5]
- Updated dependencies [a94e123b6]
  - @tinacms/search@1.0.2
  - @tinacms/schema-tools@1.4.6
  - @tinacms/toolkit@1.7.6

## 1.5.9

### Patch Changes

- c385b5615: Initial implementation of search functionality
- d2ddfa5a6: Remove type: module from TinaCMS package
- 9489d5d47: Add `{type: "module"}` to tinacms package
- Updated dependencies [c385b5615]
  - @tinacms/schema-tools@1.4.5
  - @tinacms/toolkit@1.7.5
  - @tinacms/search@1.0.1

## 1.5.8

### Patch Changes

- Updated dependencies [cc621f665]
  - @tinacms/toolkit@1.7.4

## 1.5.7

### Patch Changes

- 385c8a865: Update Media Manager to sync media from Cloud dashboard
- ccd928bc3: Fix to decode the folder name from the url
- Updated dependencies [70c74bb55]
- Updated dependencies [385c8a865]
- Updated dependencies [1aea2c6a4]
  - @tinacms/toolkit@1.7.3

## 1.5.6

### Patch Changes

- 5a6018916: Add support for "quick editing". By adding the `[data-tina-field]` attribute to your elements, editors can click to see the
  correct form and field focused in the sidebar.

  This work closely resembles the ["Active Feild Indicator"](https://tina-io-git-quick-edit-tinacms.vercel.app/docs/editing/active-field-indicator/) feature.
  Which will be phased in out place of this in the future. Note that the attribute name is different, `[data-tinafield]` is the value
  for the "Active Field Indicator" while `[data-tina-field]` is the new attribute.

  The `tinaField` helper function should now only be used with the `[data-tina-field]` attibute.

  Adds experimental support for Vercel previews, the `useVisualEditing` hook from `@tinacms/vercel-previews` can be used
  to activate edit mode and listen for Vercel edit events.

- Updated dependencies [63dd98904]
- Updated dependencies [b3d98d159]
- Updated dependencies [7f95c1ce5]
  - @tinacms/toolkit@1.7.2

## 1.5.5

### Patch Changes

- Updated dependencies [beb179279]
  - @tinacms/schema-tools@1.4.4

## 1.5.4

### Patch Changes

- f6e2ec5e9: fix issue with single document naviation

## 1.5.3

### Patch Changes

- 3532d07f3: fix issue where a user was unable to create a document with templates
- 6d1465fd8: Fix auto navigate logic in GetCollection to only be active for Documents and not Folders

## 1.5.2

### Patch Changes

- e7f4c0a96: Fix issue where sortFields are undefined
- ff8673515: Trim whitespace from readonly token to ignore any accidental whitespace from cut and paste

## 1.5.1

### Patch Changes

- 790b1e1ae: Fix issue where contextual editing was not working for singleton collection
- eba7e5e5e: Simplify formify logic
- Updated dependencies [eba7e5e5e]
  - @tinacms/toolkit@1.7.1

## 1.5.0

### Minor Changes

- eeedcfd30: Adds folder support in the admin. See [this PR](https://github.com/tinacms/tinacms/pull/3750) for more info and a demo.

### Patch Changes

- 675c4cfde: Fixes [this type issue](https://github.com/tinacms/tinacms/issues/3799)
- 40dd5b7ef: Show a simple message to editors to alert them to the fact that sorting by a non-required field can exclude some documents. The message will only appear when an editor actually runs a sort using a non-required field. The original issue issue is visible in this video: https://www.loom.com/share/244853da315e4f959ebf371d662192dd
- 0f90e9520: Fix routing issues with the folder update.
  - Back button goes back to the folder you were in
  - Admin navigation works as expected
- d9d773a24: feat: Add ability to duplicate documents
- 63454fa1e: Fix: do not set Authorization header if token not present
- Updated dependencies [f14f59a96]
- Updated dependencies [eeedcfd30]
- Updated dependencies [804639965]
  - @tinacms/schema-tools@1.4.3
  - @tinacms/toolkit@1.7.0

## 1.4.6

### Patch Changes

- 709b6f2ec: Fix template menu UI, image delete button
- Updated dependencies [709b6f2ec]
  - @tinacms/toolkit@1.6.4

## 1.4.5

### Patch Changes

- 75d5ed359: Add html tag back into rich-text response

## 1.4.4

### Patch Changes

- 7c750e370: Fix the initialization of sort order in collection list when previous desc sort order in local storage
- Updated dependencies [2a32a0b99]
- Updated dependencies [6f491f38c]
  - @tinacms/toolkit@1.6.3

## 1.4.3

### Patch Changes

- 1370ebae6: Update branching refresh logic to not refresh when a new branch is created. Instead it will be added to the list of branches in memory
- Updated dependencies [1370ebae6]
  - @tinacms/toolkit@1.6.2

## 1.4.2

### Patch Changes

- 0626ba381: If you have a collection with

  ```ts
  ui: {
    allowedActions: {
      create: false,
      delete: false,
    }
  },
  ```

  and it only contains one document. Instead of navigating to the collection list page it will navigate to the document edit page.

- Updated dependencies [a70204500]
  - @tinacms/schema-tools@1.4.2

## 1.4.1

### Patch Changes

- 9a8074889: Consolidate payload transform logic
- d0c4801b7: cancel index polling when component is unmounted
- Updated dependencies [9a8074889]
- Updated dependencies [d0c4801b7]
- Updated dependencies [c48326846]
  - @tinacms/schema-tools@1.4.1
  - @tinacms/toolkit@1.6.1

## 1.4.0

### Minor Changes

- 76c984bcc: Use new API endpoint in content api reqests

### Patch Changes

- 202cd714d: Internal updates to the CLI
- Updated dependencies [084a39d2c]
- Updated dependencies [76c984bcc]
- Updated dependencies [5809796cf]
- Updated dependencies [785748400]
- Updated dependencies [54aac9017]
  - @tinacms/toolkit@1.6.0
  - @tinacms/schema-tools@1.4.0
  - @tinacms/sharedctx@1.0.1

## 1.3.3

### Patch Changes

- Updated dependencies [973e83f1f]
- Updated dependencies [d1cf65999]
  - @tinacms/toolkit@1.5.2
  - @tinacms/schema-tools@1.3.4

## 1.3.2

### Patch Changes

- Updated dependencies [f07d8f165]
  - @tinacms/toolkit@1.5.1

## 1.3.1

### Patch Changes

- Updated dependencies [ee4543ea5]
- Updated dependencies [817b10b8a]
- Updated dependencies [743246851]
  - @tinacms/toolkit@1.5.0
  - @tinacms/schema-tools@1.3.3
  - @tinacms/sharedctx@1.0.1

## 1.3.0

### Minor Changes

- 4cd5cd4f7: Refactor: Remove previewSrc from imageAPI

### Patch Changes

- 964a6985b: Remove warning about TinaProvider
- 9c277e179: fix: make rich text errors scrollable
- 8d5c923c7: fix: When current branch doesn't exist, handle error more gracefully
- Updated dependencies [be3eac32f]
- Updated dependencies [4cd5cd4f7]
- Updated dependencies [9cf869d40]
- Updated dependencies [0a5297800]
- Updated dependencies [9c277e179]
- Updated dependencies [7a3e86ba1]
- Updated dependencies [8d5c923c7]
- Updated dependencies [353899de1]
- Updated dependencies [01b858e41]
- Updated dependencies [0b7687424]
  - @tinacms/toolkit@1.4.0
  - @tinacms/schema-tools@1.3.3
  - @tinacms/sharedctx@1.0.1

## 1.2.2

### Patch Changes

- 0e6093a8d: Fixes branch switcher accessed from the branch banner, adds indexing status to branch list, improves UI clarity.
- 9d38f4b78: Only redirect to preview if the user is using a router.

  See [this video](https://www.loom.com/share/69345c21c3f94c57997ac0a19c9768a8) for more details.

- b984f1a7c: Fixes the error when a user clears the date filter input
- 071b8fe59: remove schema info log when schema in up to date
- c97ffc20d: Add schema checks to ensure the local and server schema are the same.
- Updated dependencies [0e6093a8d]
- Updated dependencies [892b4e39e]
- Updated dependencies [c97ffc20d]
  - @tinacms/toolkit@1.3.4
  - @tinacms/schema-tools@1.3.2

## 1.2.1

### Patch Changes

- bb7f00db1: Fix issue where collections would not refresh if you chose the "None" filter after selecting a filter
- 42536f6e2: Groups filter inputs in a form so pressing 'enter' will filter the collection list
- 5d024e4f1: Add branch banner to sidebar and admin
- Updated dependencies [f1f3938d9]
- Updated dependencies [e732906b6]
- Updated dependencies [5d024e4f1]
  - @tinacms/toolkit@1.3.3
  - @tinacms/schema-tools@1.3.1

## 1.2.0

### Minor Changes

- efd56e769: Replace Store with AbstractLevel in Database. Update CLI to allow user to configure Database.

### Patch Changes

- efd56e769: Remove license headers
- 50f86caed: Adds filtering to the admin IU
- Updated dependencies [efd56e769]
- Updated dependencies [efd56e769]
- Updated dependencies [50f86caed]
  - @tinacms/schema-tools@1.3.0
  - @tinacms/sharedctx@1.0.1
  - @tinacms/toolkit@1.3.2

## 1.1.5

### Patch Changes

- Updated dependencies [09e716538]
  - @tinacms/toolkit@1.3.1

## 1.1.4

### Patch Changes

- Updated dependencies [84fe97ca7]
- Updated dependencies [b4facb6ca]
- Updated dependencies [e7c404bcf]
- Updated dependencies [e8776aa59]
- Updated dependencies [e019a200a]
  - @tinacms/schema-tools@1.2.1
  - @tinacms/toolkit@1.3.0

## 1.1.3

### Patch Changes

- Updated dependencies [c627ebe92]
- Updated dependencies [7d41435df]
- Updated dependencies [3165f397d]
- Updated dependencies [ef7c4043a]
- Updated dependencies [b2952a298]
  - @tinacms/toolkit@1.2.1
  - @tinacms/schema-tools@1.2.0
  - @tinacms/sharedctx@1.0.0

## 1.1.2

### Patch Changes

- cd82190fb: Adding warning for billing
- Updated dependencies [7554ea362]
- Updated dependencies [a8c2f674b]
- Updated dependencies [cd82190fb]
- Updated dependencies [4ebc44068]
  - @tinacms/schema-tools@1.1.0
  - @tinacms/toolkit@1.2.0

## 1.1.1

### Patch Changes

- 7495f032b: Added `onLogout` hook function and a logout redirect page in the admin
- 64599e300: Enable custom component for lic in TinaMarkdown
- de693ea17: remove network request for redundant collection fetch
- Updated dependencies [7495f032b]
- Updated dependencies [de37c9eff]
- Updated dependencies [de693ea17]
  - @tinacms/schema-tools@1.0.3
  - @tinacms/toolkit@1.1.1

## 1.1.0

### Minor Changes

- 11b32f712: Enable custom component for text in TinaMarkdown

## 1.0.2

### Patch Changes

- c1ac4bf10: Added a `onLogin` Callback function that is called when the user logs in.

  EX:

  ```ts
  import { defineConfig } from "tinacms";

  export default defineConfig({
    admin: {
      auth: {
        onLogin: () => {
          console.log("On Log in!");
        },
      },
    },
    /// ...
  });
  ```

- Updated dependencies [5a1e6faaf]
- Updated dependencies [c91bc0fc9]
- Updated dependencies [7c1425a82]
- Updated dependencies [c1ac4bf10]
  - @tinacms/toolkit@1.1.0
  - @tinacms/schema-tools@1.0.2

## 1.0.1

### Patch Changes

- 93234705a: Better user experience when the document creation fails due to existing filename
- Updated dependencies [8a92941bb]
- Updated dependencies [08e02ec21]
- Updated dependencies [03d83633b]
- Updated dependencies [93234705a]
- Updated dependencies [55ab9c26c]
  - @tinacms/toolkit@1.0.1
  - @tinacms/schema-tools@1.0.1

## 1.0.0

### Major Changes

- 958d10c82: Tina 1.0 Release

  Make sure you have updated to th "iframe" path: https://tina.io/blog/upgrading-to-iframe/

### Patch Changes

- Updated dependencies [958d10c82]
  - @tinacms/schema-tools@1.0.0
  - @tinacms/sharedctx@1.0.0
  - @tinacms/toolkit@1.0.0

## 0.70.2

### Patch Changes

- a5d6722c7: Adds the ability to hide the delete and create buttons.

  EX,

  ```ts
  export default defineConfig({
    collections: [
      {
        label: "Global",
        name: "global",
        path: "content/global",
        ui: {
          global: true,
          allowedActions: {
            create: false,
            delete: false,
          },
        },
        format: "json",
        fields: [
          //...
        ],
      },
    ],
  });
  ```

- Updated dependencies [a5d6722c7]
  - @tinacms/schema-tools@0.2.2

## 0.70.1

### Patch Changes

- 6c93834a2: Update config and schema types
- b12957885: Nest `defaultItem` under UI
- Updated dependencies [6c93834a2]
  - @tinacms/schema-tools@0.2.1

## 0.70.0

### Minor Changes

- 774abcf9c: - `staticConfig` becomes `defineConfig`
  - `defineConfig` becomes `defineLegacyConfig`
  - Deprecate `config` property in the schema

### Patch Changes

- 2e0a98d61: Improve types on TinaMarkdown
- f7d3cf532: Add useEditState hook
- c3f307f46: Add deprecation warnings on pre-iframe apis
- 0ead00fa8: Fix warning about missing "encoding" dependency
- 8f28bfbd5: Fix the option labels
- Updated dependencies [774abcf9c]
- Updated dependencies [245a65dfe]
- Updated dependencies [7dda334e5]
  - @tinacms/schema-tools@0.2.0
  - @tinacms/toolkit@0.58.5

## 0.69.22

### Patch Changes

- Updated dependencies [6ce6085e8]
  - @tinacms/toolkit@0.58.4

## 0.69.21

### Patch Changes

- Updated dependencies [48de42bc0]
  - @tinacms/toolkit@0.58.3

## 0.69.20

### Patch Changes

- 97f0b6472: Add raw editor support for static mode. Use `~` for preview path.
- Updated dependencies [194123d26]
  - @tinacms/toolkit@0.58.2

## 0.69.19

### Patch Changes

- c4f9607ce: Add validation to schema
- Updated dependencies [c4f9607ce]
  - @tinacms/schema-tools@0.1.9

## 0.69.18

### Patch Changes

- 31a2fefed: Fix text truncation in list and modal
- 009fe3180: Re-export helper utilities from @tinacms/schema-tools
- Updated dependencies [31a2fefed]
  - @tinacms/toolkit@0.58.1
  - @tinacms/schema-tools@0.1.8
  - @tinacms/sharedctx@0.1.3

## 0.69.17

### Patch Changes

- 2422e505d: Removed styled-components as a dependency in tinacms.
  Removed deprecated react-toolbar in @tinacms/toolkit.
- Updated dependencies [2422e505d]
- Updated dependencies [431d73980]
  - @tinacms/toolkit@0.58.0
  - @tinacms/schema-tools@0.1.8
  - @tinacms/sharedctx@0.1.3

## 0.69.16

### Patch Changes

- Updated dependencies [005e1d699]
- Updated dependencies [46bc9c4e5]
  - @tinacms/schema-tools@0.1.8
  - @tinacms/toolkit@0.57.12

## 0.69.15

### Patch Changes

- 0c8c571d5: Custom filename field component, fix text field classes
- Updated dependencies [b1a357f60]
- Updated dependencies [0c8c571d5]
  - @tinacms/schema-tools@0.1.7
  - @tinacms/toolkit@0.57.11

## 0.69.14

### Patch Changes

- c6e3bd321: Fix issue where slugify function breaks templates
- Updated dependencies [c6e3bd321]
- Updated dependencies [a60d96862]
  - @tinacms/schema-tools@0.1.6
  - @tinacms/toolkit@0.57.10

## 0.69.13

### Patch Changes

- ea4a8e1b0: Fixed issue where filename would not always update.

## 0.69.12

### Patch Changes

- 183249b11: - deprecate: `defaultValue`
  - add `defaultItem` to the collection (as a function or an object)

  ```ts
  defaultItem: () => {
    const m = new Date()
    return {
      title: 'New Page',
      test: 'This is a default value of the test field',
      filename: `new-page-${
        m.getUTCFullYear() +
        '-' +
        (m.getUTCMonth() + 1) +
        '-' +
        m.getUTCDate()
      }`,
    }
  },
  ```

  - Allow `datetime` field to be undefined or empty

- 8060d0949: Provide filename customization API.

  ```ts
  name: 'posts',
  path: 'content/posts',
  ui: {
       filename: {
          slugify: (values) => mySlugifyFunc(values),
          disabled: true
          // other field props like `label`, `component`, `parse` can still be used too
        }
  },
  ```

  If one is using `isTitle` a default slugify function is added that slugifys the title.

- Updated dependencies [183249b11]
- Updated dependencies [8060d0949]
  - @tinacms/schema-tools@0.1.5
  - @tinacms/toolkit@0.57.9

## 0.69.11

### Patch Changes

- Updated dependencies [eeab510d9]
  - @tinacms/toolkit@0.57.8

## 0.69.10

### Patch Changes

- Updated dependencies [4dc971b95]
  - @tinacms/toolkit@0.57.7

## 0.69.9

### Patch Changes

- Updated dependencies [566386f30]
  - @tinacms/toolkit@0.57.6

## 0.69.8

### Patch Changes

- 0513ae416: Increase defualt file limit from 10 to 50
- 64c40e6fc: change hardcoded content api url to be dynamic
- f3439ea35: Replace loading message and hide forms while loading.
- 48032e2ba: Use tinaio url config override in the client
- 112b7271d: fix vulnerabilities
- 8688dbff9: Add links to TinaCloud project setting from sidebar
- Updated dependencies [4b9a2252f]
- Updated dependencies [f581f263d]
- Updated dependencies [4e0a609cd]
- Updated dependencies [fd90b7f49]
- Updated dependencies [7ae1b0697]
- Updated dependencies [ee354c708]
- Updated dependencies [f3439ea35]
- Updated dependencies [48032e2ba]
- Updated dependencies [112b7271d]
- Updated dependencies [4efe31214]
- Updated dependencies [8688dbff9]
  - @tinacms/toolkit@0.57.5
  - @tinacms/schema-tools@0.1.4
  - @tinacms/sharedctx@0.1.3

## 0.69.7

### Patch Changes

- 9183157c4: This allows us to use a leaner `define` function for the standalone config. Right now we're balancing a lot on the `defineSchema/defineConfig` types and have a few overlapping things like `client`, which accepts both an optional object with `referenceDepth` config as well as the autogenerated http client.

  One thing it does that's a bit different is it uses the `apiUrl` from the client generation function and sends it through as a global constant to the Vite app, this avoids the need for the generated `client`.

- 4adf12619: Add support for experimental iframe mode
- Updated dependencies [9183157c4]
- Updated dependencies [4adf12619]
- Updated dependencies [f8b89379c]
  - @tinacms/schema-tools@0.1.3
  - @tinacms/toolkit@0.57.4

## 0.69.6

### Patch Changes

- Updated dependencies [777b1e08a]
  - @tinacms/schema-tools@0.1.2

## 0.69.5

### Patch Changes

- bf89a3720: allow boolean fields in admin collection list sort control
- fd4d8c8ff: Add `router` property on collections. This replaces the need for using the RouteMapper plugin.

  ```ts
  ...
    name: 'post',
    path: 'posts',
    ui: {
      router: ({ document }) => {
        // eg. post items can be previewed at posts/hello-world
        return `/posts/${document._sys.filename}`;
      },
    },
  ...
  ```

  Add `global` property on collections. This replaces the need for `formifyCallback` in most cases

  ```ts
  ...
    name: 'post',
    path: 'posts',
    ui: {
      global: true
    },
  ...
  ```

- e650bc571: User interface for synchronization log event display
- Updated dependencies [59ff1bb10]
- Updated dependencies [232ae6d52]
- Updated dependencies [1dd9d01e2]
- Updated dependencies [fd4d8c8ff]
- Updated dependencies [54dd48115]
- Updated dependencies [e650bc571]
- Updated dependencies [9e5da3103]
  - @tinacms/schema-tools@0.1.1
  - @tinacms/toolkit@0.57.3

## 0.69.4

### Patch Changes

- 5029265ed: Fixes an issue where collections which used `templates` would error on the admin list page due to the recent addition of filters. Filters will only work for collections with `fields` at this time
- 2b60a7bd8: Fix handling of formify for template collections when `...on Document` is used

## 0.69.3

### Patch Changes

- 0ad8075aa: Errors are now blocking modals.
- Updated dependencies [0ad8075aa]
  - @tinacms/toolkit@0.57.2

## 0.69.2

### Patch Changes

- b369d7238: Update dependencies to fix vulnerabilities in external packages.
- 541605aa8: Fix list page breaking for templates on collection
- 2182dc2a6: Allow paths to start with numeric characters
- Updated dependencies [b369d7238]
  - @tinacms/toolkit@0.57.1

## 0.69.1

### Patch Changes

- 9ea28113e: Fixes an issue where `collections` with `templates` weren't generating forms in the sidebar

## 0.69.0

### Minor Changes

- 7b0dda55e: Updates to the `rich-text` component as well the shape of the `rich-text` field response from the API
  - Adds support for isTitle on MDX elements
  - Fixes issues related to nested marks
  - Uses monaco editor for code blocks
  - Improves styling of nested list items
  - Improves handling of rich-text during reset
  - No longer errors on unrecognized JSX/html, instead falls back to print `No component provided for <compnonent name>`
  - No longer errors on markdown parsing errors, instead falls back to rendering markdown as a string, customizable via the TinaMarkdown component (invalid_markdown prop)
  - Prepares rich-text component for raw mode - where you can edit the raw markdown directly in the Tina form. This will be available in future release.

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
  - @tinacms/schema-tools@0.1.0
  - @tinacms/toolkit@0.57.0
  - @tinacms/sharedctx@0.1.2

## 0.68.15

### Patch Changes

- 028e10686: Adding sorting in the CMS
- Updated dependencies [028e10686]
  - @tinacms/toolkit@0.56.37

## 0.68.14

### Patch Changes

- 329b72e7a: fix types in createClient
- ef94f2b59: BREAKING CHANGE: Deprecate dated defineConfig use:
  - clientId & branch should instead be passed to defineSchema.
  - defineConfig now needs to take in the client.
    See tina.io for upgrade details: https://tina.io/blog/tina-v-0.69.0
- 7334ec5be: Client now throws an error when a non 200 status code is returned.
- Updated dependencies [870a32f18]
- Updated dependencies [090a5b995]
- Updated dependencies [660247b6b]
  - @tinacms/schema-tools@0.0.9
  - @tinacms/toolkit@0.56.36

## 0.68.13

### Patch Changes

- b0dfc6205: Fixed bug where objects where not being copied
- Updated dependencies [b0dfc6205]
  - @tinacms/schema-tools@0.0.8

## 0.68.12

### Patch Changes

- 7d87eb6b7: Add `loadCustomStore` to top schema config
- 67e291e56: Add support for ES modules
- f3c6b0f36: Fix an issue where changes to a field weren't reflected on the page when typing quickly
- 7a45e4e12: Added a media sync button that adds new media to tina-cloud. This button only appears when you are not in local mode and have the new media store enable
- Updated dependencies [7d87eb6b7]
- Updated dependencies [67e291e56]
- Updated dependencies [7a45e4e12]
- Updated dependencies [ae23e9ad6]
- Updated dependencies [489be9cb1]
  - @tinacms/schema-tools@0.0.7
  - @tinacms/sharedctx@0.1.2
  - @tinacms/toolkit@0.56.35

## 0.68.11

### Patch Changes

- 42af73648: Adds more useful error messages from internalClient
- Updated dependencies [ea9c190e8]
  - @tinacms/toolkit@0.56.34

## 0.68.10

### Patch Changes

- d95b73974: Fix collection list page delete modal
- 7b77fe1b5: Add a default TinaMediaStore for repo-based media
- Updated dependencies [2ef5a1f33]
- Updated dependencies [fb73fb355]
- Updated dependencies [7b77fe1b5]
- Updated dependencies [99a13024d]
  - @tinacms/toolkit@0.56.33
  - @tinacms/schema-tools@0.0.6
  - @tinacms/sharedctx@0.1.1

All notable changes to `tinacms/packages/tinacms` will be documented in this file.

Note: For root tinacms changes, please refer to the [CHANGELOG.md](https://github.com/tinacms/tinacms/CHANGELOG.md) specific to root `tinacms`.

## 0.68.9

### Patch Changes

- 1f7d3ca3d: Use custom wrapper class for tailwind type plugin
- cceef726e: Fix login ui issue
- Updated dependencies [1f7d3ca3d]
- Updated dependencies [f6cb634c2]
- Updated dependencies [6c17f0160]
- Updated dependencies [cceef726e]
  - @tinacms/toolkit@0.56.32
  - @tinacms/schema-tools@0.0.5
  - @tinacms/sharedctx@0.1.1

## 0.68.8

### Patch Changes

- 999f0895a: Set font family on heading elements
- 41be5e7fc: Fixes subitem links to use breadcrumbs
- Updated dependencies [999f0895a]
  - @tinacms/toolkit@0.56.31

## 0.68.7

### Patch Changes

- aaaa5bb09: Added pagination to the CMS
- e06dbb3ca: Adds `waitForDB` cmd to cli
- Updated dependencies [aaaa5bb09]
  - @tinacms/toolkit@0.56.30

## 0.68.6

### Patch Changes

- 2cc206b1a: Improve mobile nav behaviour
- 8998df207: fix: update tina client with the current branch from local storage
- Updated dependencies [58a7a00f7]
- Updated dependencies [2cc206b1a]
- Updated dependencies [aaadefd2d]
  - @tinacms/toolkit@0.56.29

## 0.68.5

### Patch Changes

- 646cad8da: Adds support for using the generated client on the frontend
- f857616f6: Rename sdk to queries
- 6e2ed31a2: Added `isTitle` property to the schema that allows the title to be displayed in the CMS
- Updated dependencies [a196198bd]
- Updated dependencies [57a4a3789]
- Updated dependencies [6e2ed31a2]
- Updated dependencies [ba1499029]
  - @tinacms/toolkit@0.56.28
  - @tinacms/schema-tools@0.0.4

## 0.68.4

### Patch Changes

- 7372f90ca: Adds a new client that can be used on the backend and frontend.
- Updated dependencies [d4f98d0fc]
- Updated dependencies [7e2272442]
  - @tinacms/toolkit@0.56.27

## 0.68.3

### Patch Changes

- 8b7ee346a: - Display label instead of name for mdx dropdown af306fa
  - Fix issue where reset triggered chagnes to the wrong rich-text field 03f6191
  - Fix issue where null children in a code block threw an error e454bce
- Updated dependencies [f6f56bcc0]
- Updated dependencies [59d33a74a]
- Updated dependencies [8b7ee346a]
- Updated dependencies [acb38bf9f]
  - @tinacms/toolkit@0.56.26

## 0.68.2

### Patch Changes

- Updated dependencies [e90647da3]
  - @tinacms/toolkit@0.56.25

## 0.68.1

### Patch Changes

- 41d666f9a: Styles list page overflow menu, removes unused prop
- e5a1152f2: Fix issue where pages that didnt use `useTina` would get a loading spinner that hangs
- Updated dependencies [41d666f9a]
  - @tinacms/toolkit@0.56.24

## 0.68.0

### Minor Changes

- 6a6f137ae: # Simplify GraphQL API

  ## `schema` must be supplied to the `<TinaCMS>` component

  Previously the `.tina/schema.ts` was only used by the Tina CLI to generate the GraphQL API. However it's now required as a prop to `<TinaCMS>`. This allows you to provide runtime logic in the `ui` property of field definitions. See the documentation on "Extending Tina" for examples.

  ## The GraphQL API has been simplified

  ### `get<collection name>` is now just the collection name

  ```graphql
  # old
  {
    getPostDocument(relativePath: $relativePath) { ... }
  }

  # new
  {
    post(relativePath: $relativePath) { ... }
  }
  ```

  ### `get<collection name>List` is now `<collection name>Connection`

  The use of the term `connection` is due to our adherence the the [relay cursor spec](https://relay.dev/graphql/connections.htm). We may offer a simplified list field in a future release

  ```graphql
  # old
  {
    getPostList { ... }
  }

  # new
  {
    postConnection { ... }
  }
  ```

  ### `getCollection` and `getCollections` are now `collection` and `collections`

  ```graphql
  # old
  {
    getCollection(collection: "post") {...}
  }
  {
    getCollections {...}
  }

  # new
  {
    collection(collection: "post") {...}
  }
  {
    collections {...}
  }
  ```

  ### No more `data` property

  The `data` property was previously where all field definitions could be found. This has been moved on level up:

  ```graphql
  # old
  {
    getPostDocument(relativePath: $relativePath) {
      data {
        title
      }
    }
  }

  # new
  {
    post(relativePath: $relativePath) {
      title
    }
  }
  ```

  #### The type for documents no longer includes "Document" at the end

  ```graphql
  # old
  {
    getPostDocument(relativePath: $relativePath) {
      data {
        author {
          ... on AuthorDocument {
            data {
              name
            }
          }
        }
      }
    }
  }

  # new
  {
    post(relativePath: $relativePath) {
      author {
        ... on Author {
          name
        }
      }
    }
  }
  ```

  ### Meta fields are now underscored

  Aside from `id`, other metadata is now underscored:

  ```graphql
  # old
  {
    getPostDocument(relativePath: $relativePath) {
      sys {
        relativePath
      }
      values
    }
  }

  # new
  {
    post(relativePath: $relativePath) {
      _sys {
        relativePath
      }
      _values
    }
  }
  ```

  ### `dataJSON` is gone

  This is identical to `_values`

  ### `form` is gone

  `form` was used internally to generate forms for the given document, however that's now handled by providing your `schema` to `<TinaCMS>`.

  ### `getDocumentList` is gone

  It's no longer possible to query all documents at once, you can query for collection documents via the `collection` query:

  ```graphql
  {
    collection {
      documents {
        edges {
          node {...}
        }
      }
    }
  }
  ```

### Patch Changes

- Updated dependencies [6a6f137ae]
  - @tinacms/toolkit@0.56.23

## 0.67.4

### Patch Changes

- 168f6cc6e: Update delete modal header
- 2a6060138: Fix url parsing issue when a branch name contained a `/`
- 3af3d6787: Fix issues with finding the template for multitemplate collections
- Updated dependencies [bf5fe0074]
  - @tinacms/toolkit@0.56.22

## 0.67.3

### Patch Changes

- Updated dependencies [d37562999]
  - @tinacms/toolkit@0.56.21

## 0.67.2

### Patch Changes

- 40afac061: updated @headlessui/react
- Updated dependencies [40afac061]
  - @tinacms/toolkit@0.56.20

## 0.67.1

### Patch Changes

- 921709a7e: Adds validation to the schema instead of only using typescript types
- 3e2d9e43a: Adds new GraphQL `deleteDocument` mutation and logic
- Updated dependencies [921709a7e]
  - @tinacms/schema-tools@0.0.3

## 0.67.0

### Minor Changes

- 86651039b: Updates to the way forms are generated in contextual editing. This lays the groundwork for
  future updates but doesn't offer new behavior yet. It does come with a small breaking change:

  [BREAKING]: The `id` of forms is now the actual document `path`. Previously this was the name of the GraphQL query node (eg. `getPostDocument`).
  If you're using the [`formifyCallback`](https://tina.io/docs/advanced/customizing-forms/#customizing-a-form) prop to create global forms, you'll probably need to update the callback to check for the appropriate id.

  Eg. `formConfig.id === 'getSiteNavsDocument'` should be something like `formConfig.id === 'content/navs/mynav.md'`

  If you're experiencing any issues with contextual editing, you can disable this flag for now by specifying `cms.flags.set('use-unstable-formify', false)`.

## 0.66.10

### Patch Changes

- 39a8c4f7d: Fix issue with unstableFormify where `Document` interface fields were not being formified properly
- ec28a129b: Update to tina admin to use the frontend schema
- a28b787c5: With the rich-text editor, inserting a soft-break (`shift+enter`), this will now result in a `<br>` tag being inserted. Note that this will save the markdown with a backslash to indicate line break (instead of multiple empty spaces):

  ```markdown
  123 Abc St\
  Charlottetown, PEI
  ```

- 93363dfc2: Prevent error on reset when nested blocks have changed in unstable formify hook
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

- 591640db0: Fixes a bug with `breadcrumbs` to account for subfolders (instead of just the `filename`) and allows Documents to be created and updated within subfolders.

  Before this fix, `breadcrumbs` was only the `basename` of the file minus the `extension`. So `my-folder-a/my-folder-b/my-file.md` would have `breadcrumbs` of `['my-file']`. With this change, `breadcrumbs` will be `['my-folder-a','my-folder-b','my-file']` (leaving out the `content/<collection>`).

- 875779ac6: Don't attempt to formify nodes which don't have data fields (ie. ...on Node)
- e8b0de1f7: Add `parentTypename` to fields to allow us to disambiguate between fields which have the same field names but different types. Example, an event from field name of `blocks.0.title` could belong to a `Cta` block or a `Hero` block, both of which have a `title` field.
- Updated dependencies [429d8e93e]
- Updated dependencies [6c517b5da]
- Updated dependencies [e81cf8867]
- Updated dependencies [abf25c673]
- Updated dependencies [801f39f62]
- Updated dependencies [0e270d878]
- Updated dependencies [e8b0de1f7]
  - @tinacms/sharedctx@0.1.1
  - @tinacms/toolkit@0.56.19
  - @tinacms/schema-tools@0.0.2

## 0.66.9

### Patch Changes

- 91d5a6073: Allow "." in file names
- 11d55f441: Add experimental useGraphQLForms hook
- f41bd62ea: Ensure client-side Tina code only runs on the browser. Without this check, we'd see a server/client mismatch like:

  ```
  warning.js:33 Warning: Expected server HTML to contain a matching <div> in <body>.
  ```

- Updated dependencies [e9a0c82cf]
- Updated dependencies [d4fdeaa9f]
- Updated dependencies [ed85f2594]
- Updated dependencies [d86e515ba]
- Updated dependencies [db0dab1d4]
  - @tinacms/toolkit@0.56.18

## 0.66.8

### Patch Changes

- 4923a2d66: Checks isAuthenticated() before making requests to the GraphQL client
- Updated dependencies [106549814]
- Updated dependencies [4923a2d66]
- Updated dependencies [a07ff39bb]
  - @tinacms/toolkit@0.56.17

## 0.66.7

### Patch Changes

- bfada9a09: Used success messaging when creating/updating a Document in the CMS

## 0.66.6

### Patch Changes

- becff2a0b: Adds define schema to the `tinacms` package (instead of `@tinacms/cli`. This is done in preparation of the extending tina work)
- ae1a5a58f: Sets `tina-admin` to default to `true`
- 3ed4c8727: Add flag for experimental new formify logic
- 5535a9970: Switches to using HashRouter for Admin
- 3ff1de06a: Upgrade to Tailwind 3
- fbdb7be01: Adds a defineConfig function to allow type hints for the tinacms config
- 24f8b057f: Handles errors better in the CMS
- Updated dependencies [ae1a5a58f]
- Updated dependencies [5535a9970]
- Updated dependencies [3ff1de06a]
- Updated dependencies [022ccd389]
- Updated dependencies [24f8b057f]
  - @tinacms/toolkit@0.56.16
  - @tinacms/sharedctx@0.1.0

## 0.66.5

### Patch Changes

- 43c834565: Adds an activity indicator throughout Admin
- 53a4550db: Allows RouteMapping to be dynamically imported
- 731451bee: Adjust the JWT token refresh logic to refresh tokens _before_ they expire.
- e102d7438: Updated auth modal to use toolkit button components
- Updated dependencies [43c834565]
  - @tinacms/toolkit@0.56.15

## 0.66.4

### Patch Changes

- cc5c8431d: Remove console.log
- Updated dependencies [af9f6c2c2]
- Updated dependencies [2e14cda5e]
- Updated dependencies [3d4c52a19]
  - @tinacms/toolkit@0.56.14

## 0.66.3

### Patch Changes

- Updated dependencies [e41b709ce]
  - @tinacms/toolkit@0.56.13

## 0.66.2

### Patch Changes

- 102628c7f: Fixes admin page wrapper scrolling
- 55cb0c5ec: Updates the relativePath field for clarity
- 9e77273d2: use collection name as fallback for label
- Updated dependencies [8c18edd5c]
- Updated dependencies [0773f6486]
- Updated dependencies [d8cd60f65]
- Updated dependencies [9e77273d2]
- Updated dependencies [63a74aece]
  - @tinacms/toolkit@0.56.12

## 0.66.1

### Patch Changes

- 3bba1817d: Integrates Chrome Components with TinaAdmin
- Updated dependencies [3bba1817d]
- Updated dependencies [415c03d25]
  - @tinacms/toolkit@0.56.11
  - @tinacms/sharedctx@0.1.0

## 0.66.0

### Minor Changes

- d6f46a9f9: fix: When passing in queries into the root TinaCMS container, don't overwrite the data prop on an empty query

### Patch Changes

- Updated dependencies [37286858e]
  - @tinacms/toolkit@0.56.10

## 0.65.3

### Patch Changes

- 0c4456c11: fix: Send update to useTina hook on the initial isLoading change

## 0.65.2

### Patch Changes

- a9b385b01: Fix mutation string for document creation

## 0.65.1

### Patch Changes

- 68284198a: fix: use user-specific document creator callback
- ccf4dcbd4: chore: Export low-level data provider from "tinacms", for the playground and other sandboz environments
- f2431c031: Fix type for code_block TinaMarkdown element

## 0.65.0

### Minor Changes

- 792f47251: useTina hook for page-level form registration

### Patch Changes

- 6a50a1368: Updates the look and feel of the Tina Sidebar
- 239382619: Introduces TinaAdminApi and consolidates types
- Updated dependencies [8ad8f03fd]
- Updated dependencies [6a50a1368]
- Updated dependencies [792f47251]
  - @tinacms/toolkit@0.56.9
  - @tinacms/sharedctx@0.1.0

## 0.64.2

### Patch Changes

- Updated dependencies [7006b38ea]
  - @tinacms/toolkit@0.56.8

## 0.64.1

### Patch Changes

- 28010a026: Adds tailwind styles to Admin Layout
- Updated dependencies [e8ca82899]
  - @tinacms/toolkit@0.56.7

## 0.64.0

### Minor Changes

- 4a3990c7e: Cloudinary media store now serves images over `https` by default. This can now be configured though the handler provided.

  To revert to the old behavior:

  ```ts
  export default createMediaHandler(
    {
      // ...
    },
    {
      useHttps: false,
    },
  );
  ```

  The default for `useHttps` is `true`

## 0.63.0

### Minor Changes

- 3897ec5d9: Replace `branch`, `clientId`, `isLocalClient` props with single `apiURL`. When working locally, this should be `http://localhost:4001/graphql`. For TinaCloud, use `https://content.tinajs.io/content/<my-client-id>/github/<my-branch>`

  ```tsx
  // _app.tsx
  // ...
  <TinaCMS apiURL={process.env.NEXT_PUBLIC_TINA_API_URL} {...pageProps}>
    {(livePageProps) => <Component {...livePageProps} />}
  </TinaCMS>
  ```

  DEPRECATION NOTICE: `branch`, `clientId`, `isLocalClient` props will be deprecated in the future

### Patch Changes

- 96e4a77e2: Fixed types
- b5c22503a: Changes messaging on login page for TinaAdmin when in local-mode
- Updated dependencies [60f939f34]
  - @tinacms/toolkit@0.56.6

## 0.62.0

### Minor Changes

- 70da62fe8: deprecated the use of `getStaticPropsForTina`

### Patch Changes

- 0afa75df1: 2342 - [TinaAdmin] Truncates the `filename` column for the Document List View
- 7dafce89d: Fixed issue where content creator was invalid
- 3de8c6165: Enabled branch creation in branch switcher
- fee183f8f: add "switch to default branch" recover option to error boundary
- 5c070a83f: feat: Add UI banner for when in localMode
- Updated dependencies [ddf81a4fd]
- Updated dependencies [20260a82d]
- Updated dependencies [0370147fb]
- Updated dependencies [3de8c6165]
- Updated dependencies [2eaad97bf]
- Updated dependencies [5c070a83f]
  - @tinacms/toolkit@0.56.5

## 0.61.1

### Patch Changes

- Updated dependencies [2c7718636]
  - @tinacms/toolkit@0.56.4

## 0.61.0

### Minor Changes

- 229feda1d: add .nvmrc file for setting preferred node version

## 0.60.3

### Patch Changes

- 4adaf15af: Fix types which weren't included in previous patch

## 0.60.2

### Patch Changes

- 816271d03: Ensure login/logout pages work when admin flag is disabled

## 0.60.1

### Patch Changes

- Updated dependencies [4700d7ae4]
  - @tinacms/toolkit@0.56.3

## 0.60.0

### Minor Changes

- 75974d0a4: Updates the TinaCloud client to do id_token & access_token refreshes when needed

### Patch Changes

- 88c209b45: Throw when TinaCloud responds with non 200 code
- dcdf1ecf0: Updates `react-router` to `v6` for `TinaAdmin`
- 47d126029: Fix support of objects in a list for MDX templates
- Updated dependencies [bc4699d2b]
  - @tinacms/toolkit@0.56.2

## 0.59.1

### Patch Changes

- ed9d48abc: Swaps starter's old admin for the new one
- f6876d30f: Alter empty sidebar message to be more specific to auto-generating logic
- Updated dependencies [f6876d30f]
- Updated dependencies [92268fc85]
  - @tinacms/toolkit@0.56.1

## 0.59.0

### Minor Changes

- df3030990: Add basic branch switcher

### Patch Changes

- 9ecceb59f: Always include `collection` for TinaAdmin `createDocument()` and `updateDocument()`
- Updated dependencies [df3030990]
  - @tinacms/toolkit@0.56.0

## 0.58.1

### Patch Changes

- e6995cfcb: Adds README for TinaAdmin
- 60729f60c: Adds a `reference` field
- 19e02829f: Add ability to control plugin layout for global plugins from formify
- Updated dependencies [60729f60c]
  - @tinacms/toolkit@0.55.4

## 0.58.0

### Minor Changes

- d1ed404ba: Add support for auto-generated SDK for type-safe data fetching

### Patch Changes

- 138ceb8c4: Clean up dependencies
- 0417e3750: Adds RouteMapperPlugin and FormMetaPlugin
- Updated dependencies [138ceb8c4]
- Updated dependencies [0417e3750]
- Updated dependencies [d9f37ea7e]
  - @tinacms/toolkit@0.55.3

## 0.57.4

### Patch Changes

- 4b7795612: Adds support for collection.templates to TinaAdmin
- a39ddc611: update media store to load only when in edit mode
- 1096fe3e4: Ensure forms unmount properly when `useGraphQLForms` unmounts

## 0.57.3

### Patch Changes

- Updated dependencies [2724c48c0]
  - @tinacms/toolkit@0.55.2

## 0.57.2

### Patch Changes

- 7849c1233: Fix styles on panel

## 0.57.1

### Patch Changes

- 9c0d48e09: Fix console errors for mdx editor
- Updated dependencies [9c0d48e09]
  - @tinacms/toolkit@0.55.1

## 0.57.0

### Minor Changes

- b99baebf1: Add rich-text editor based on mdx, bump React dependency requirement to 16.14

### Patch Changes

- 891623c7c: Adds support for List and Update to TinaAdmin
- d5e3adf37: Adds support for Log In & Log Out to TinaAdmin
- Updated dependencies [b99baebf1]
  - @tinacms/toolkit@0.55.0

## 0.56.3

### Patch Changes

- 67df49220: Allow dashes in filenames for content creator
- Updated dependencies [b961c7417]
  - @tinacms/toolkit@0.54.1

## 0.56.2

### Patch Changes

- 84a86358f: Fix bug which reset the form onChange for GraphQL forms

## 0.56.1

### Patch Changes

- a05aa61bd: Fix issue where forms weren't being removed when the page unmounted
  - @tinacms/toolkit@0.54.0

## 0.56.0

### Minor Changes

- c6e2dd69a: Updated Wrapper component so that it can be build without loading the media store
- 3f9cad860: A warning message is added to warn the user if they are using a staticRequest at run time.

### Patch Changes

- 2908f8176: Fixes an issue where nested reference fields weren't updated properly when their values changed.
- 08ef183a0: Allow tina.io URLs to be supplied as a a prop:

  ```tsx
  <TinaEditProvider
    editMode={
      <TinaCMS
        branch="main"
        clientId={NEXT_PUBLIC_TINA_CLIENT_ID}
        tinaioConfig={{
          baseUrl: "some-base.io"
        }}
        //...
  ```

  Or just the identity/content URLs:

  ```tsx
  <TinaEditProvider
    editMode={
      <TinaCMS
        branch="main"
        clientId={NEXT_PUBLIC_TINA_CLIENT_ID}
        tinaioConfig={{
          identityApiUrl: "https://some-base.io"
          // AND/OR
          contentApiUrl: "https://content.some-base.io"
        }}
        //...
  ```

- Updated dependencies [9213d5608]
- Updated dependencies [b59f23295]
- Updated dependencies [a419056b6]
- Updated dependencies [ded8dfbee]
- Updated dependencies [5df9fe543]
- Updated dependencies [9d68b058f]
- Updated dependencies [91cebe5bc]
  - @tinacms/toolkit@0.54.0

## 0.55.2

### Patch Changes

- Updated dependencies [7b149a4e7]
- Updated dependencies [906d72c50]
  - @tinacms/toolkit@0.53.0

## 0.55.1

### Patch Changes

- 9b27192fe: Build packages with new scripting, which includes preliminary support for ES modules.
- Updated dependencies [9b27192fe]
  - @tinacms/toolkit@0.52.3

## 0.55.0

### Minor Changes

- d0e896561: Provide better error boundary message and visual affordances to user in <ErrorBoundary />.
- 27c1fd382: Adds a close button to the TinaCloud auth model so a user is not suck in edit mode.

## 0.54.4

### Patch Changes

- Updated dependencies [6b1cbf916]
  - @tinacms/toolkit@0.52.2

## 0.54.3

### Patch Changes

- Updated dependencies [4de977f63]
  - @tinacms/toolkit@0.52.1

## 0.54.2

### Patch Changes

- d1ef2545f: Ensure `undefined` values aren't passed back from getStaticPropsForTina

## 0.54.1

### Patch Changes

- Updated dependencies [b4f5e973f]
  - @tinacms/toolkit@0.52.0

## 0.54.0

### Minor Changes

- 3af2c075c: Loading state now resets in useGraphqlForms
- 515fc3ffd: Don't treat cloud client with missing client-id as local client

### Patch Changes

- Updated dependencies [634524925]
  - @tinacms/toolkit@0.51.0

## 0.53.0

### Minor Changes

- 1b8bb5d0f: fix: don't throw error on missing client id

### Patch Changes

- f863d8be8: Fixes an issue where new documents returned a 404 when on a hosted deployement. Instead, `getStaticPropsForTina` will catch and return an empty object for the data key. This allows us to replace it with real data client-side.

## 0.52.0

### Minor Changes

- 8a20437c: Expose a createGlobalForm function in formifyCallback that creates a screen plugin

### Patch Changes

- d31df43d: Handles situations where `currentFields` is not an Array
- 271a72d7: Use collection label (defined in schema.ts) as form label

## 0.51.0

### Minor Changes

- 6dfbfed0: Added variables to useGraphqlForms dependencies in order to update data when variables change

### Patch Changes

- Updated dependencies [e074d555]
  - @tinacms/toolkit@0.50.1

## 0.50.1

### Patch Changes

- 3f05aad1: Fix race condition where `values` was taking longer to update in React state, making the data syncing run too early
- 76e3a8a7: Properly uses formifyCallback and documentCreatorCallback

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

- 434d61d4: Use the default import from 'tinacms' to set up the Tina context:

  ```jsx
  // pages/_app.js
  import TinaCMS from "tinacms";

  const App = ({ Component, pageProps }) => {
    return (
      <TinaCMS
        // Required: The query from your `getStaticProps` request
        query={pageProps.query}
        // Required: The variables from your `getStaticProps` request
        variables={pageProps.variables} // Variables used in your query
        // Required: The data from your `getStaticProps` request
        data={pageProps.data}
        // Optional: Set to true when working with the local API
        isLocalClient={true}
        // Optional: When using TinaCloud, specify the git branch
        branch="main"
        // Optional: Your identifier when connecting to TinaCloud
        clientId="<some-id-from-tina-cloud>"
        // Optional: A callback for altering the CMS object if needed
        cmsCallback={(cms) => {}}
        // Optional: A callback for altering the form generation if needed
        formifyCallback={(args) => {}}
        // Optional: A callback for altering the document creator plugin
        documentCreatorCallback={(args) => {}}
      >
        {(livePageProps) => <Component {...livePageProps} />}
      </TinaCMS>
    );
  };

  export default App;
  ```

  To load TinaCMS dynamically, use the EditState context:

  ```jsx
  // pages/_app.js
  import dynamic from 'next/dynamic'
  import { TinaEditProvider } from 'tinacms/dist/edit-state'
  const TinaCMS = dynamic(() => import('tinacms'), { ssr: false })

  const App({ Component, pageProps }) {
    return (
      <>
        <TinaEditProvider
          editMode={
            <TinaCMS {...pageProps}>
              {livePageProps => <Component {...livePageProps} />}
            </TinaCMS>
          }
        >
          <Component {...pageProps} />
        </TinaEditProvider>
      </>
    )
  }

  export default App
  ```

- Updated dependencies [7f3c8c1a]
  - @tinacms/toolkit@0.44.0

## 0.4.0

### Minor Changes

- ab4e388b: Updates where LoadingDots is imported from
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

### Patch Changes

- d42e2bcf: Adds number, datetime, and boolean fields back into primitive field generators
- 95244e14: Early return for query nodes which can't be formified
- Updated dependencies [7351d92f]
  - tina-graphql-helpers@0.1.2

## 0.3.0

### Minor Changes

- 96ee3eb1: Revisited useDocumentCreatorPlugin to improve the UX

## 0.2.23

### Patch Changes

- Bump packages to reflect new changest capabilities
- Updated dependencies [undefined]
  - tina-graphql-helpers@0.1.1

## 0.2.22

### Patch Changes

- Updated dependencies [undefined]
  - tina-graphql-helpers@0.1.0
