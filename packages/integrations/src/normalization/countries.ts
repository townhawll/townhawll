import { normalizeCountryCode } from "./text.ts";

// ISO 3166-1 alpha-2 countries/territories, plus the widely used Kosovo code.
const codes = `AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ
BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ
CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ
DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR
GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY
HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP
KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY
MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ
NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY
QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ
TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ
VA VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW`.split(/\s+/);
const supported = new Set(codes);
const names = new Intl.DisplayNames(["en"], {
  type: "region",
  fallback: "none",
});
// CLDR can alias former countries to modern successors. Preserve historical identity.
const historicalNames = new Map([
  ["SU", "Soviet Union"],
  ["YU", "Yugoslavia"],
  ["CS", "Serbia and Montenegro"],
  ["AN", "Netherlands Antilles"],
  ["DD", "East Germany"],
  ["TP", "East Timor"],
  ["ZR", "Zaire"],
  ["BU", "Burma"],
  ["FX", "Metropolitan France"],
]);

/** Display country names; never expose an unknown/raw code as a user-facing label. */
export function countryName(value: string): string {
  const code = normalizeCountryCode(value);
  if (!code) return "Unknown country";
  return historicalNames.get(code) ?? names.of(code) ?? "Unknown country";
}

export const COUNTRY_OPTIONS = codes
  .map((code) => ({ code, name: countryName(code) }))
  .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

export function selectableCountryCode(value: string): string | null {
  const code = normalizeCountryCode(value);
  return code && supported.has(code) ? code : null;
}
