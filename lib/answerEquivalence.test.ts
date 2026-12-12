/**
 * Wave 43 Job H — symbol-keyboard answer equivalence.
 * Run: npx tsx lib/answerEquivalence.test.ts
 */
import assert from "node:assert";
import {
  answersEquivalent,
  normalizeSymbolText,
  parseWrittenNumber,
  writtenNumbersEqual,
} from "./answerEquivalence";

let checks = 0;
function eq(student: string, key: string, options?: { accentInsensitive?: boolean }) {
  assert.equal(
    answersEquivalent(student, key, options),
    true,
    `${student} should equal ${key}`,
  );
  checks += 1;
}
function ne(student: string, key: string, options?: { accentInsensitive?: boolean }) {
  assert.equal(
    answersEquivalent(student, key, options),
    false,
    `${student} should NOT equal ${key}`,
  );
  checks += 1;
}
function undecided(student: string, key: string) {
  assert.equal(
    answersEquivalent(student, key),
    null,
    `${student} vs ${key} should be undecided locally`,
  );
  checks += 1;
}

// Fractions / decimals / vulgar fractions
eq("1/2", "0.5");
eq("0.5", "1/2");
eq("½", "0.5");
eq("½", "1/2");
eq("1 1/2", "1.5");
eq("1½", "3/2");
eq("2/4", "1/2");
eq(".5", "0.50");
eq("1,000", "1000");
ne("1/2", "1/3");
ne("0.5", "0.6");
ne("8", "8.4");
ne("8", "9");

// Sig-fig rounding tolerance
eq("3.1", "3.14");
eq("0.33", "1/3");
eq("99.9", "99.86");
ne("3.2", "3.14");
ne("98.86", "99.86");

// Percent is its own unit
eq("50%", "50 percent");
eq("50%", "50 per cent");
ne("0.5", "50%");
ne("50%", "51%");

// Exponents / subscripts / roots
eq("x^2", "x²");
eq("x²", "x^2");
eq("x₁", "x_1");
eq("x^-1", "x⁻¹");
eq("x^n", "xⁿ");
eq("2x^2", "2x²");
eq("√9", "3");
eq("sqrt(9)", "3");
eq("√x", "sqrt(x)");
eq("2^3", "8");
ne("x^2", "x^3");
ne("x²", "x³");
ne("2x", "3x");
ne("x+1", "x+2");

// Expression formatting / order / equations
eq("2x", "x*2");
eq("2×x", "2x");
eq("x+1", "1+x");
eq("x=5", "5=x");
eq("x=5", "5");
eq("5", "x = 5");
eq("(x+1)", "x+1");
eq("y=x^2", "y=x²");
undecided("(x+1)^2", "x^2+2x+1");
undecided("xy", "yx");

// Chemistry: subscripts, charges, groups, hydrates
eq("H2O", "H₂O");
eq("H₂O", "H2O");
eq("CO2", "CO₂");
eq("SO4^2-", "SO₄²⁻");
eq("Ca(OH)2", "Ca(OH)₂");
eq("Fe^3+", "Fe³⁺");
eq("Cl-", "Cl⁻");
eq("CuSO4·5H2O", "CuSO₄·5H₂O");
ne("H2O", "H2O2");
ne("H₂O", "H₂O₂");
ne("NaCl2", "NaCl");
ne("CO2", "CO");

// Units: synonyms, conversion, omission, wrong unit
eq("5 meters", "5 m");
eq("5m", "5 meters");
eq("500 cm", "5 m");
eq("5 m", "500 centimeters");
eq("2 kg", "2000 g");
eq("90 minutes", "1.5 hours");
eq("1 liter", "1000 ml");
eq("3 ft", "36 in");
eq("60 km/h", "16.67 m/s");
eq("5", "5 m");
eq("5 m", "5");
eq("90°", "90 degrees");
eq("20°C", "20 degrees Celsius");
ne("5 cm", "5 m");
ne("5 kg", "5 m");
ne("20°C", "25°C");

// Accents: tolerant by default, strict for language assignments
eq("café", "cafe");
eq("niño", "nino");
eq("résumé", "resume");
ne("sí", "si", { accentInsensitive: false });
ne("café", "cafe", { accentInsensitive: false });
eq("sí", "sí", { accentInsensitive: false });

// Text: article/case formatting equal, different words undecided
eq("the mitochondria", "mitochondria");
eq("Paris", "paris");
undecided("Paris", "London");
undecided("NYC", "New York City");

// Job T confirmations: whitespace / case / units are formatting
eq(" 0.5 ", "1/2");
eq("  1/2  ", " 0.5 ");
eq("\t x^2 \n", " X² ");
eq("  H2O ", " h₂o ");
eq(" 5 Meters ", "500 CM");
eq("  CAFÉ ", " cafe ");
eq(" 50 % ", "50 PERCENT");
ne(" 0.5 ", " 1/3 ");
ne(" X^2 ", " x^3 ");

// Prose normalisation keeps prepositions and converts units
assert.equal(
  normalizeSymbolText("It is in the mitochondria, 5 meters long"),
  "it is in the mitochondria, 5 m long",
);
checks += 1;
assert.equal(normalizeSymbolText("x² + H₂O"), "x^2 + h_2o");
checks += 1;

// Written-number precision rules
assert.equal(writtenNumbersEqual(parseWrittenNumber("3.1")!, parseWrittenNumber("3.14")!), true);
assert.equal(writtenNumbersEqual(parseWrittenNumber("8")!, parseWrittenNumber("8.4")!), false);
assert.equal(parseWrittenNumber("1/0"), null);
checks += 3;

console.log(`answerEquivalence: ${checks} checks passed.`);
