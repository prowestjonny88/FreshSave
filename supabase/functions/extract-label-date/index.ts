import { extractLabelDate } from "./handler.ts";

Deno.serve((request) => extractLabelDate(request, (key) => Deno.env.get(key)));
