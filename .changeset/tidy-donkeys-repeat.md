---
'@tinacms/cli': patch
---

Fix `tinacms build` generating `tina/__generated__/types.ts` with duplicate `*Filter` input and enum declarations. `@graphql-codegen/typescript-operations` v6 re-emits every input and enum its operations use, which collided with the declarations written by the `typescript` plugin in the same module and broke non-`tsc` consumers such as Babel-based docgen with `SyntaxError: Identifier '...' has already been declared`.
