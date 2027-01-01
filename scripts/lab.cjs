const fs = require("node:fs");
const { execFileSync } = require("node:child_process");
const [
  file = "data/lantern.json",
  channel = "silent",
  action = "catalogue",
  arg,
] = process.argv.slice(2);

process.env.ATLAS_FILE = file;
const { atlas, search, evaluate, mix } = require("../dist/logic");
const {
  validateAtlas,
  canonicalizeAtlas,
  atlasRevisionId,
  generateAtlas,
  keeperAdvantage,
  bruteForceEnumerate,
  informationMap,
} = require("../dist/atlas");
const { optimiseLottery, underwaterExperiment } = require("../dist/lottery");

function run() {
  switch (action) {
    case "validate": {
      const raw = JSON.parse(fs.readFileSync(file, "utf8"));
      const valid = validateAtlas(raw);
      const canonical = canonicalizeAtlas(valid);
      return { valid: true, revision: atlasRevisionId(canonical), canonical };
    }
    case "generate": {
      const seed = Number(arg || 42);
      return generateAtlas(seed);
    }
    case "catalogue":
      return search(channel, atlas);
    case "lottery":
      return optimiseLottery(channel, atlas);
    case "underwater":
      return underwaterExperiment(channel, atlas);
    case "keeper":
      return keeperAdvantage(atlas);
    case "infomap":
      return informationMap(atlas, channel);
    case "bruteforce":
      return bruteForceEnumerate(channel, atlas);
    case "check": {
      const out = execFileSync(
        process.execPath,
        ["scripts/checker.cjs", file, arg],
        { encoding: "utf8" },
      );
      return JSON.parse(out);
    }
    default:
      throw Error(
        "Use validate, generate, catalogue, lottery, underwater, keeper, infomap, bruteforce, or check",
      );
  }
}

console.log(JSON.stringify(run(), null, 2));
