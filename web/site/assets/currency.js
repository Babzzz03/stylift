// Visitor-local pricing display and currency selection for the website checkout.
(() => {
  const REGION_CURRENCY = {
    US: "USD", GB: "GBP", CA: "CAD", AU: "AUD", NZ: "NZD", IN: "INR", JP: "JPY", CN: "CNY", KR: "KRW",
    NG: "NGN", GH: "GHS", KE: "KES", ZA: "ZAR", AE: "AED", SA: "SAR", SG: "SGD", HK: "HKD", CH: "CHF",
    MX: "MXN", BR: "BRL", AR: "ARS", CL: "CLP", CO: "COP", PE: "PEN", PH: "PHP", ID: "IDR", TH: "THB", VN: "VND", TR: "TRY", EG: "EGP", MA: "MAD", TN: "TND", DZ: "DZD", NO: "NOK",
    SE: "SEK", DK: "DKK", PL: "PLN", CZ: "CZK", HU: "HUF", RO: "RON", IL: "ILS", QA: "QAR", KW: "KWD",
    BH: "BHD", OM: "OMR", JO: "JOD", PK: "PKR", BD: "BDT", TW: "TWD", MY: "MYR", UG: "UGX", TZ: "TZS", ET: "ETB", RW: "RWF", MU: "MUR", BW: "BWP", ZM: "ZMW", NA: "NAD", SZ: "SZL", LS: "LSL", GM: "GMD", LR: "LRD", SL: "SLL", AO: "AOA", MZ: "MZN", AT: "EUR", BE: "EUR", BG: "EUR", CY: "EUR", DE: "EUR",
    EE: "EUR", ES: "EUR", FI: "EUR", FR: "EUR", GR: "EUR", HR: "EUR", IE: "EUR", IT: "EUR", LT: "EUR",
    LU: "EUR", LV: "EUR", MT: "EUR", NL: "EUR", PT: "EUR", SI: "EUR", SK: "EUR", AD: "EUR", MC: "EUR",
    SM: "EUR", VA: "EUR", XK: "EUR", BF: "XOF", BJ: "XOF", CI: "XOF", GW: "XOF", ML: "XOF", NE: "XOF", SN: "XOF", TG: "XOF", CM: "XAF", CF: "XAF", TD: "XAF", CG: "XAF", GQ: "XAF", GA: "XAF", RU: "RUB", UA: "UAH", GE: "GEL", AZ: "AZN", KZ: "KZT", UZ: "UZS", AM: "AMD", RS: "RSD", BA: "BAM", MK: "MKD", AL: "ALL", IS: "ISK",
  };
  const CURRENCIES = [
    ["NGN", "Nigerian naira"], ["USD", "US dollar"], ["EUR", "Euro"], ["GBP", "British pound"], ["CAD", "Canadian dollar"],
    ["AUD", "Australian dollar"], ["NZD", "New Zealand dollar"], ["GHS", "Ghanaian cedi"], ["KES", "Kenyan shilling"],
    ["ZAR", "South African rand"], ["INR", "Indian rupee"], ["JPY", "Japanese yen"], ["CNY", "Chinese yuan"],
    ["KRW", "South Korean won"], ["AED", "UAE dirham"], ["SAR", "Saudi riyal"], ["SGD", "Singapore dollar"],
    ["HKD", "Hong Kong dollar"], ["CHF", "Swiss franc"], ["MXN", "Mexican peso"], ["BRL", "Brazilian real"],
    ["PHP", "Philippine peso"], ["IDR", "Indonesian rupiah"], ["THB", "Thai baht"], ["VND", "Vietnamese dong"],
    ["TRY", "Turkish lira"], ["EGP", "Egyptian pound"], ["NOK", "Norwegian krone"], ["SEK", "Swedish krona"],
    ["DKK", "Danish krone"], ["PLN", "Polish złoty"], ["CZK", "Czech koruna"], ["HUF", "Hungarian forint"],
    ["RON", "Romanian leu"], ["ILS", "Israeli new shekel"], ["QAR", "Qatari riyal"], ["KWD", "Kuwaiti dinar"],
    ["PKR", "Pakistani rupee"], ["BDT", "Bangladeshi taka"], ["TWD", "Taiwan dollar"], ["MYR", "Malaysian ringgit"],
    ["ARS", "Argentine peso"], ["CLP", "Chilean peso"], ["COP", "Colombian peso"], ["PEN", "Peruvian sol"], ["BHD", "Bahraini dinar"], ["OMR", "Omani rial"], ["JOD", "Jordanian dinar"],
    ["UGX", "Ugandan shilling"], ["TZS", "Tanzanian shilling"], ["ETB", "Ethiopian birr"], ["RWF", "Rwandan franc"], ["MUR", "Mauritian rupee"], ["BWP", "Botswana pula"], ["ZMW", "Zambian kwacha"],
    ["NAD", "Namibian dollar"], ["SZL", "Swazi lilangeni"], ["LSL", "Lesotho loti"], ["GMD", "Gambian dalasi"], ["LRD", "Liberian dollar"], ["SLL", "Sierra Leonean leone"], ["AOA", "Angolan kwanza"],
    ["MZN", "Mozambican metical"], ["XOF", "West African CFA franc"], ["XAF", "Central African CFA franc"], ["MAD", "Moroccan dirham"], ["TND", "Tunisian dinar"], ["DZD", "Algerian dinar"],
    ["RUB", "Russian ruble"], ["UAH", "Ukrainian hryvnia"], ["GEL", "Georgian lari"], ["AZN", "Azerbaijani manat"], ["KZT", "Kazakhstani tenge"], ["UZS", "Uzbekistani soʻm"], ["AMD", "Armenian dram"],
    ["RSD", "Serbian dinar"], ["BAM", "Bosnia and Herzegovina convertible mark"], ["MKD", "Macedonian denar"], ["ALL", "Albanian lek"], ["ISK", "Icelandic króna"],
  ];
  const supported = new Set(CURRENCIES.map(([code]) => code));
  const storageKey = "stylelift-price-currency";
  function regionFrom(locale) {
    try { return new Intl.Locale(locale).region || ""; } catch { return ""; }
  }
  function detected() {
    for (const locale of navigator.languages?.length ? navigator.languages : [navigator.language]) {
      const currency = REGION_CURRENCY[regionFrom(locale)];
      if (currency && supported.has(currency)) return currency;
    }
    return "NGN";
  }
  function get() {
    let saved = "";
    try { saved = localStorage.getItem(storageKey) || ""; } catch {}
    return supported.has(saved) ? saved : detected();
  }
  function set(currency) {
    if (!supported.has(currency)) return;
    try { localStorage.setItem(storageKey, currency); } catch {}
  }
  async function prices(currency = get()) {
    const response = await fetch(`/api/pricing/currency?currency=${encodeURIComponent(currency)}`, { cache: "no-store" });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || result.currency !== currency || !result.prices) throw new Error(result.error || "Local prices are unavailable.");
    return result;
  }
  window.StyleLiftCurrency = { currencies: CURRENCIES, detected, get, prices, set };
})();
