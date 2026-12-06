import { TOPICS } from "../../content/topics";

/**
 * /topics.json: Schemata's topic ids, for DSA Atlas and Structura to link to
 * (https://himanshu-mamgain.github.io/schemata/topics/<id>). GitHub Pages allows reading it from any site.
 */
export const dynamic = "force-static";

export function GET() {
  return Response.json(TOPICS);
}
