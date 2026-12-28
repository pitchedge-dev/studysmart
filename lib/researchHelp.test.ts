import assert from "node:assert/strict";
import {
  parseWikipediaSources,
  researchPrompt,
  wikipediaResearchUrl,
} from "./researchHelp";

// URL targets Wikipedia's API with the student's question encoded.
const url = wikipediaResearchUrl("why is the sky blue?");
assert.ok(url.startsWith("https://en.wikipedia.org/w/api.php?"));
assert.ok(url.includes("gsrsearch=why+is+the+sky+blue%3F"));

// Parsing keeps API order, drops pages with no extract / bad URL,
// and never invents a link.
const payload = {
  query: {
    pages: {
      "2": {
        index: 2,
        title: "Rayleigh scattering",
        fullurl: "https://en.wikipedia.org/wiki/Rayleigh_scattering",
        extract: "Rayleigh scattering is the elastic scattering of light by particles much smaller than the wavelength of the radiation, which explains the blue colour of the daytime sky.",
      },
      "1": {
        index: 1,
        title: "Diffuse sky radiation",
        fullurl: "https://en.wikipedia.org/wiki/Diffuse_sky_radiation",
        extract: "Diffuse sky radiation is solar radiation reaching the Earth surface after having been scattered from the direct solar beam by molecules or particulates in the atmosphere.",
      },
      "3": { index: 3, title: "No extract", fullurl: "https://en.wikipedia.org/wiki/X", extract: "short" },
      "4": {
        index: 4,
        title: "Offsite",
        fullurl: "https://example.com/fake",
        extract: "This extract is long enough to pass the length check but the URL is not Wikipedia, so it must be dropped entirely from the sources.",
      },
    },
  },
};
const sources = parseWikipediaSources(payload);
assert.equal(sources.length, 2);
assert.equal(sources[0].title, "Diffuse sky radiation");
assert.equal(sources[1].title, "Rayleigh scattering");
assert.deepEqual(parseWikipediaSources(null), []);
assert.deepEqual(parseWikipediaSources({}), []);

// Prompt numbers sources and forbids ungrounded claims.
const prompt = researchPrompt("why is the sky blue?", sources);
assert.ok(prompt.includes("[1] Diffuse sky radiation"));
assert.ok(prompt.includes("[2] Rayleigh scattering"));
assert.ok(prompt.includes("Use ONLY the numbered sources"));

console.log("researchHelp tests passed");
