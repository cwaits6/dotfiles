// A docs page (.md or .mdx) that two branches change is not worth waiting for: one page often
// covers many features, and land's rebase settles a clash in it.
export const isDocsPage = (path: string) => /\.mdx?$/i.test(path);
