import { config } from "zod";

// The CSP in public/_headers forbids eval. Zod otherwise probes for it with
// new Function() the first time a schema is built, which the browser reports
// as a CSP violation. Imported first in main.tsx so it runs before any schema.
config({ jitless: true });
