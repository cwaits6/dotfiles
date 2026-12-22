// Checks the project never waits for and never fixes: its advisory_checks setting, words
// matched whole and in any case against the check's name.
const words = (process.env.INPUTS_ADVISORY_CHECKS ?? "").split(",").map((w) => w.trim()).filter(Boolean);
const escape = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const pattern = words.length ? new RegExp(`(?<!\\w)(${words.map(escape).join("|")})(?!\\w)`, "i") : null;
export const isAdvisory = (check: string) => pattern?.test(check) ?? false;
