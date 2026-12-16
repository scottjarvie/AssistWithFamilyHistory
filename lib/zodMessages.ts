// zod/mini ships no message text, so parse errors would read "Invalid input". Loading full zod's
// English messages (about 1 KB gzip) keeps every error identical to full zod. Import this beside
// `zod/mini` in any schema whose errors can reach a person.
import { config } from "zod/mini";
import en from "zod/v4/locales/en.js";

config(en());
