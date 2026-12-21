// Where a visitor is, for showing prices in their currency. Order: the country the hosting network reports (Cloudflare's
// cf-ipcountry and the like, when the host passes it on), then the browser's time zone (Africa/Lagos is Nigeria whatever
// language the browser speaks), then the region in Accept-Language, then nothing (prices stay in US dollars).
// Nothing is looked up elsewhere and nothing is kept.

// IANA time zones by country (from tzdata's zone.tab), plus older names some systems still report
const ZONES = {
  AD: "Europe/Andorra", AE: "Asia/Dubai", AF: "Asia/Kabul", AG: "America/Antigua", AI: "America/Anguilla",
  AL: "Europe/Tirane", AM: "Asia/Yerevan", AO: "Africa/Luanda",
  AQ: "Antarctica/McMurdo Antarctica/Casey Antarctica/Davis Antarctica/DumontDUrville Antarctica/Mawson Antarctica/Palmer Antarctica/Rothera Antarctica/Syowa Antarctica/Troll Antarctica/Vostok",
  AR: "America/Argentina/Buenos_Aires America/Argentina/Cordoba America/Argentina/Salta America/Argentina/Jujuy America/Argentina/Tucuman America/Argentina/Catamarca America/Argentina/La_Rioja America/Argentina/San_Juan America/Argentina/Mendoza America/Argentina/San_Luis America/Argentina/Rio_Gallegos America/Argentina/Ushuaia",
  AS: "Pacific/Pago_Pago", AT: "Europe/Vienna",
  AU: "Australia/Lord_Howe Antarctica/Macquarie Australia/Hobart Australia/Melbourne Australia/Sydney Australia/Broken_Hill Australia/Brisbane Australia/Lindeman Australia/Adelaide Australia/Darwin Australia/Perth Australia/Eucla",
  AW: "America/Aruba", AX: "Europe/Mariehamn", AZ: "Asia/Baku", BA: "Europe/Sarajevo", BB: "America/Barbados",
  BD: "Asia/Dhaka", BE: "Europe/Brussels", BF: "Africa/Ouagadougou", BG: "Europe/Sofia", BH: "Asia/Bahrain",
  BI: "Africa/Bujumbura", BJ: "Africa/Porto-Novo", BL: "America/St_Barthelemy", BM: "Atlantic/Bermuda",
  BN: "Asia/Brunei", BO: "America/La_Paz", BQ: "America/Kralendijk",
  BR: "America/Noronha America/Belem America/Fortaleza America/Recife America/Araguaina America/Maceio America/Bahia America/Sao_Paulo America/Campo_Grande America/Cuiaba America/Santarem America/Porto_Velho America/Boa_Vista America/Manaus America/Eirunepe America/Rio_Branco",
  BS: "America/Nassau", BT: "Asia/Thimphu", BW: "Africa/Gaborone", BY: "Europe/Minsk", BZ: "America/Belize",
  CA: "America/St_Johns America/Halifax America/Glace_Bay America/Moncton America/Goose_Bay America/Blanc-Sablon America/Toronto America/Iqaluit America/Atikokan America/Winnipeg America/Resolute America/Rankin_Inlet America/Regina America/Swift_Current America/Edmonton America/Cambridge_Bay America/Inuvik America/Vancouver America/Creston America/Dawson_Creek America/Fort_Nelson America/Whitehorse America/Dawson",
  CC: "Indian/Cocos", CD: "Africa/Kinshasa Africa/Lubumbashi", CF: "Africa/Bangui", CG: "Africa/Brazzaville",
  CH: "Europe/Zurich", CI: "Africa/Abidjan", CK: "Pacific/Rarotonga",
  CL: "America/Santiago America/Coyhaique America/Punta_Arenas Pacific/Easter", CM: "Africa/Douala",
  CN: "Asia/Shanghai Asia/Urumqi", CO: "America/Bogota", CR: "America/Costa_Rica", CU: "America/Havana",
  CV: "Atlantic/Cape_Verde", CW: "America/Curacao", CX: "Indian/Christmas", CY: "Asia/Nicosia Asia/Famagusta",
  CZ: "Europe/Prague", DE: "Europe/Berlin Europe/Busingen", DJ: "Africa/Djibouti", DK: "Europe/Copenhagen",
  DM: "America/Dominica", DO: "America/Santo_Domingo", DZ: "Africa/Algiers",
  EC: "America/Guayaquil Pacific/Galapagos", EE: "Europe/Tallinn", EG: "Africa/Cairo", EH: "Africa/El_Aaiun",
  ER: "Africa/Asmara", ES: "Europe/Madrid Africa/Ceuta Atlantic/Canary", ET: "Africa/Addis_Ababa",
  FI: "Europe/Helsinki", FJ: "Pacific/Fiji", FK: "Atlantic/Stanley",
  FM: "Pacific/Chuuk Pacific/Pohnpei Pacific/Kosrae", FO: "Atlantic/Faroe", FR: "Europe/Paris",
  GA: "Africa/Libreville", GB: "Europe/London", GD: "America/Grenada", GE: "Asia/Tbilisi", GF: "America/Cayenne",
  GG: "Europe/Guernsey", GH: "Africa/Accra", GI: "Europe/Gibraltar",
  GL: "America/Nuuk America/Danmarkshavn America/Scoresbysund America/Thule", GM: "Africa/Banjul",
  GN: "Africa/Conakry", GP: "America/Guadeloupe", GQ: "Africa/Malabo", GR: "Europe/Athens",
  GS: "Atlantic/South_Georgia", GT: "America/Guatemala", GU: "Pacific/Guam", GW: "Africa/Bissau",
  GY: "America/Guyana", HK: "Asia/Hong_Kong", HN: "America/Tegucigalpa", HR: "Europe/Zagreb",
  HT: "America/Port-au-Prince", HU: "Europe/Budapest", ID: "Asia/Jakarta Asia/Pontianak Asia/Makassar Asia/Jayapura",
  IE: "Europe/Dublin", IL: "Asia/Jerusalem", IM: "Europe/Isle_of_Man", IN: "Asia/Kolkata", IO: "Indian/Chagos",
  IQ: "Asia/Baghdad", IR: "Asia/Tehran", IS: "Atlantic/Reykjavik", IT: "Europe/Rome", JE: "Europe/Jersey",
  JM: "America/Jamaica", JO: "Asia/Amman", JP: "Asia/Tokyo", KE: "Africa/Nairobi", KG: "Asia/Bishkek",
  KH: "Asia/Phnom_Penh", KI: "Pacific/Tarawa Pacific/Kanton Pacific/Kiritimati", KM: "Indian/Comoro",
  KN: "America/St_Kitts", KP: "Asia/Pyongyang", KR: "Asia/Seoul", KW: "Asia/Kuwait", KY: "America/Cayman",
  KZ: "Asia/Almaty Asia/Qyzylorda Asia/Qostanay Asia/Aqtobe Asia/Aqtau Asia/Atyrau Asia/Oral", LA: "Asia/Vientiane",
  LB: "Asia/Beirut", LC: "America/St_Lucia", LI: "Europe/Vaduz", LK: "Asia/Colombo", LR: "Africa/Monrovia",
  LS: "Africa/Maseru", LT: "Europe/Vilnius", LU: "Europe/Luxembourg", LV: "Europe/Riga", LY: "Africa/Tripoli",
  MA: "Africa/Casablanca", MC: "Europe/Monaco", MD: "Europe/Chisinau", ME: "Europe/Podgorica", MF: "America/Marigot",
  MG: "Indian/Antananarivo", MH: "Pacific/Majuro Pacific/Kwajalein", MK: "Europe/Skopje", ML: "Africa/Bamako",
  MM: "Asia/Yangon", MN: "Asia/Ulaanbaatar Asia/Hovd", MO: "Asia/Macau", MP: "Pacific/Saipan",
  MQ: "America/Martinique", MR: "Africa/Nouakchott", MS: "America/Montserrat", MT: "Europe/Malta",
  MU: "Indian/Mauritius", MV: "Indian/Maldives", MW: "Africa/Blantyre",
  MX: "America/Mexico_City America/Cancun America/Merida America/Monterrey America/Matamoros America/Chihuahua America/Ciudad_Juarez America/Ojinaga America/Mazatlan America/Bahia_Banderas America/Hermosillo America/Tijuana",
  MY: "Asia/Kuala_Lumpur Asia/Kuching", MZ: "Africa/Maputo", NA: "Africa/Windhoek", NC: "Pacific/Noumea",
  NE: "Africa/Niamey", NF: "Pacific/Norfolk", NG: "Africa/Lagos", NI: "America/Managua", NL: "Europe/Amsterdam",
  NO: "Europe/Oslo", NP: "Asia/Kathmandu", NR: "Pacific/Nauru", NU: "Pacific/Niue",
  NZ: "Pacific/Auckland Pacific/Chatham", OM: "Asia/Muscat", PA: "America/Panama", PE: "America/Lima",
  PF: "Pacific/Tahiti Pacific/Marquesas Pacific/Gambier", PG: "Pacific/Port_Moresby Pacific/Bougainville",
  PH: "Asia/Manila", PK: "Asia/Karachi", PL: "Europe/Warsaw", PM: "America/Miquelon", PN: "Pacific/Pitcairn",
  PR: "America/Puerto_Rico", PS: "Asia/Gaza Asia/Hebron", PT: "Europe/Lisbon Atlantic/Madeira Atlantic/Azores",
  PW: "Pacific/Palau", PY: "America/Asuncion", QA: "Asia/Qatar", RE: "Indian/Reunion", RO: "Europe/Bucharest",
  RS: "Europe/Belgrade",
  RU: "Europe/Kaliningrad Europe/Moscow Europe/Kirov Europe/Volgograd Europe/Astrakhan Europe/Saratov Europe/Ulyanovsk Europe/Samara Asia/Yekaterinburg Asia/Omsk Asia/Novosibirsk Asia/Barnaul Asia/Tomsk Asia/Novokuznetsk Asia/Krasnoyarsk Asia/Irkutsk Asia/Chita Asia/Yakutsk Asia/Khandyga Asia/Vladivostok Asia/Ust-Nera Asia/Magadan Asia/Sakhalin Asia/Srednekolymsk Asia/Kamchatka Asia/Anadyr",
  RW: "Africa/Kigali", SA: "Asia/Riyadh", SB: "Pacific/Guadalcanal", SC: "Indian/Mahe", SD: "Africa/Khartoum",
  SE: "Europe/Stockholm", SG: "Asia/Singapore", SH: "Atlantic/St_Helena", SI: "Europe/Ljubljana",
  SJ: "Arctic/Longyearbyen", SK: "Europe/Bratislava", SL: "Africa/Freetown", SM: "Europe/San_Marino",
  SN: "Africa/Dakar", SO: "Africa/Mogadishu", SR: "America/Paramaribo", SS: "Africa/Juba", ST: "Africa/Sao_Tome",
  SV: "America/El_Salvador", SX: "America/Lower_Princes", SY: "Asia/Damascus", SZ: "Africa/Mbabane",
  TC: "America/Grand_Turk", TD: "Africa/Ndjamena", TF: "Indian/Kerguelen", TG: "Africa/Lome", TH: "Asia/Bangkok",
  TJ: "Asia/Dushanbe", TK: "Pacific/Fakaofo", TL: "Asia/Dili", TM: "Asia/Ashgabat", TN: "Africa/Tunis",
  TO: "Pacific/Tongatapu", TR: "Europe/Istanbul", TT: "America/Port_of_Spain", TV: "Pacific/Funafuti",
  TW: "Asia/Taipei", TZ: "Africa/Dar_es_Salaam", UA: "Europe/Simferopol Europe/Kyiv", UG: "Africa/Kampala",
  UM: "Pacific/Midway Pacific/Wake",
  US: "America/New_York America/Detroit America/Kentucky/Louisville America/Kentucky/Monticello America/Indiana/Indianapolis America/Indiana/Vincennes America/Indiana/Winamac America/Indiana/Marengo America/Indiana/Petersburg America/Indiana/Vevay America/Chicago America/Indiana/Tell_City America/Indiana/Knox America/Menominee America/North_Dakota/Center America/North_Dakota/New_Salem America/North_Dakota/Beulah America/Denver America/Boise America/Phoenix America/Los_Angeles America/Anchorage America/Juneau America/Sitka America/Metlakatla America/Yakutat America/Nome America/Adak Pacific/Honolulu",
  UY: "America/Montevideo", UZ: "Asia/Samarkand Asia/Tashkent", VA: "Europe/Vatican", VC: "America/St_Vincent",
  VE: "America/Caracas", VG: "America/Tortola", VI: "America/St_Thomas", VN: "Asia/Ho_Chi_Minh", VU: "Pacific/Efate",
  WF: "Pacific/Wallis", WS: "Pacific/Apia", YE: "Asia/Aden", YT: "Indian/Mayotte", ZA: "Africa/Johannesburg",
  ZM: "Africa/Lusaka", ZW: "Africa/Harare",
};
const OLD_NAMES = {
  "Asia/Calcutta": "IN", "Asia/Saigon": "VN", "Asia/Katmandu": "NP", "Asia/Rangoon": "MM", "Asia/Dacca": "BD", "Asia/Thimbu": "BT",
  "Asia/Ujung_Pandang": "ID", "Asia/Ulan_Bator": "MN", "Asia/Chongqing": "CN", "Asia/Harbin": "CN", "Asia/Kashgar": "CN", "Asia/Istanbul": "TR",
  "Europe/Kiev": "UA", "Europe/Uzhgorod": "UA", "Europe/Zaporozhye": "UA", "Europe/Belfast": "GB", "Europe/Nicosia": "CY", "Europe/Tiraspol": "MD",
  "America/Buenos_Aires": "AR", "America/Cordoba": "AR", "America/Godthab": "GL", "America/Indianapolis": "US", "America/Louisville": "US",
  "America/Fort_Wayne": "US", "America/Knox_IN": "US", "America/Shiprock": "US", "America/Montreal": "CA", "America/Coral_Harbour": "CA",
  "America/Ensenada": "MX", "America/Santa_Isabel": "MX", "America/Porto_Acre": "BR", "America/Virgin": "VI", "America/Atka": "US",
  "Africa/Asmera": "ER", "Africa/Timbuktu": "ML", "Atlantic/Faeroe": "FO", "Atlantic/Jan_Mayen": "SJ", "Australia/ACT": "AU",
  "Australia/Canberra": "AU", "Australia/NSW": "AU", "Australia/North": "AU", "Australia/Queensland": "AU", "Australia/South": "AU",
  "Australia/Tasmania": "AU", "Australia/Victoria": "AU", "Australia/West": "AU", "Pacific/Truk": "FM", "Pacific/Ponape": "FM",
  "Pacific/Enderbury": "KI", "Pacific/Samoa": "AS", "Antarctica/South_Pole": "AQ",
  GB: "GB", "GB-Eire": "GB", Eire: "IE", Israel: "IL", Japan: "JP", Singapore: "SG", Turkey: "TR", Egypt: "EG", Iran: "IR", Hongkong: "HK",
  ROC: "TW", ROK: "KR", PRC: "CN", NZ: "NZ", Poland: "PL", Portugal: "PT", Iceland: "IS", Jamaica: "JM", Libya: "LY", Cuba: "CU",
};
const ZONE_COUNTRY = new Map();
for (const [country, zones] of Object.entries(ZONES)) for (const zone of zones.split(" ")) ZONE_COUNTRY.set(zone, country);
for (const [zone, country] of Object.entries(OLD_NAMES)) ZONE_COUNTRY.set(zone, country);

// the currency each country pays in (countries not listed see US dollars)
export const REGION_CURRENCY = {
  US: "USD", GB: "GBP", CA: "CAD", AU: "AUD", NZ: "NZD", IN: "INR", JP: "JPY", CN: "CNY", KR: "KRW", NG: "NGN",
  GH: "GHS", KE: "KES", ZA: "ZAR", AE: "AED", SA: "SAR", SG: "SGD", HK: "HKD", CH: "CHF", MX: "MXN", BR: "BRL",
  AR: "ARS", CL: "CLP", CO: "COP", PE: "PEN", PH: "PHP", ID: "IDR", TH: "THB", VN: "VND", TR: "TRY", EG: "EGP",
  MA: "MAD", TN: "TND", DZ: "DZD", NO: "NOK", SE: "SEK", DK: "DKK", PL: "PLN", CZ: "CZK", HU: "HUF", RO: "RON",
  IL: "ILS", QA: "QAR", KW: "KWD", BH: "BHD", OM: "OMR", JO: "JOD", PK: "PKR", BD: "BDT", TW: "TWD", MY: "MYR",
  UG: "UGX", TZ: "TZS", ET: "ETB", RW: "RWF", MU: "MUR", BW: "BWP", ZM: "ZMW", NA: "NAD", SZ: "SZL", LS: "LSL",
  GM: "GMD", LR: "LRD", SL: "SLL", AO: "AOA", MZ: "MZN", AT: "EUR", BE: "EUR", BG: "EUR", CY: "EUR", DE: "EUR",
  EE: "EUR", ES: "EUR", FI: "EUR", FR: "EUR", GR: "EUR", HR: "EUR", IE: "EUR", IT: "EUR", LT: "EUR", LU: "EUR",
  LV: "EUR", MT: "EUR", NL: "EUR", PT: "EUR", SI: "EUR", SK: "EUR", AD: "EUR", MC: "EUR", SM: "EUR", VA: "EUR",
  XK: "EUR", BF: "XOF", BJ: "XOF", CI: "XOF", GW: "XOF", ML: "XOF", NE: "XOF", SN: "XOF", TG: "XOF", CM: "XAF",
  CF: "XAF", TD: "XAF", CG: "XAF", GQ: "XAF", GA: "XAF", RU: "RUB", UA: "UAH", GE: "GEL", AZ: "AZN", KZ: "KZT",
  UZ: "UZS", AM: "AMD", RS: "RSD", BA: "BAM", MK: "MKD", AL: "ALL", IS: "ISK",
};

/** The country of an IANA time zone ("Africa/Lagos" → "NG"), or "". */
export function countryOfZone(zone) {
  const z = String(zone || "").slice(0, 64);
  if (ZONE_COUNTRY.has(z)) return ZONE_COUNTRY.get(z);
  if (z.startsWith("US/")) return "US";
  if (z.startsWith("Canada/")) return "CA";
  if (z.startsWith("Brazil/")) return "BR";
  if (z.startsWith("Mexico/")) return "MX";
  if (z.startsWith("Chile/")) return "CL";
  return "";
}

// what a hosting network may say about the visitor's country (ignored: XX unknown, T1 Tor, EU/AP blocks)
const COUNTRY_HEADERS = ["cf-ipcountry", "x-vercel-ip-country", "cloudfront-viewer-country", "x-appengine-country", "x-country-code", "fastly-geo-country"];
const realCountry = (v) => /^[A-Z]{2}$/.test(v) && !["XX", "T1", "EU", "AP", "ZZ"].includes(v) ? v : "";

/** { country, from } from the request's headers and the time zone the browser sent. from: network, time zone, language or "". */
export function whereIs(headers = {}, zone = "") {
  for (const name of COUNTRY_HEADERS) {
    const country = realCountry(String(headers[name] || "").trim().toUpperCase());
    if (country) return { country, from: "network" };
  }
  const byZone = countryOfZone(zone);
  if (byZone) return { country: byZone, from: "time zone" };
  for (const part of String(headers["accept-language"] || "").split(",").slice(0, 8)) {
    const tag = part.split(";")[0].trim();
    const m = tag.match(/^[a-z]{2,3}(?:-[A-Za-z]{4})?-([A-Za-z]{2})\b/);
    if (m) return { country: m[1].toUpperCase(), from: "language" };
  }
  return { country: "", from: "" };
}

/** The currency to show a visitor: their country's, if StyleLift lists it, else US dollars. */
export function currencyFor(country, supported) {
  const c = REGION_CURRENCY[country];
  return c && (!supported || supported.has(c)) ? c : "USD";
}
