# Contributing to ALGO Tables

The easiest way to help is to report data that is wrong or missing.

## Report a problem or suggest a project

[Open a "Wrong or missing data" issue](https://github.com/algotables/algotables.github.io/issues/new?template=wrong-data.md) with the page link, what you expected and a source anyone can check.

## Send a fix yourself

App and account names live in `registry/` (`apps.json`, `labels.json`). Each entry cites a source, such as the project's own SDK or docs. Private individuals are not labelled.

Before opening a pull request, run `node collect/test.mjs` (Node 22, no dependencies) and check that it says all checks passed.
