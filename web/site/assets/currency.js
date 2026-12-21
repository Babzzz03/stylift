// Visitor-local pricing display and currency selection for the website checkout. Which currency a visitor sees
// is decided on the server from where they are (web/geo.mjs); prices live in web/prices.mjs.
(() => {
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
  // the browser's time zone: the server reads the country from it (Africa/Lagos is Nigeria, whatever language the
  // browser speaks), unless the hosting network already says where the visitor is (web/geo.mjs)
  function zone() {
    try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ""; } catch { return ""; }
  }
  /** The visitor's own choice, if they made one in the menu. */
  function chosen() {
    let saved = "";
    try { saved = localStorage.getItem(storageKey) || ""; } catch {}
    return supported.has(saved) ? saved : "";
  }
  /** What to ask prices for: the visitor's choice, or "auto" (the server picks from where they are). */
  function get() {
    return chosen() || "auto";
  }
  function set(currency) {
    if (!supported.has(currency)) return;
    try { localStorage.setItem(storageKey, currency); } catch {}
  }
  /** { currency, approximate, prices, country?, from? } for a currency code or "auto". */
  async function prices(currency = get()) {
    const query = currency === "auto" ? `auto&tz=${encodeURIComponent(zone())}` : encodeURIComponent(currency);
    const response = await fetch(`/api/pricing/currency?currency=${query}`, { cache: "no-store" });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || !result.prices || !supported.has(result.currency) || (currency !== "auto" && result.currency !== currency)) throw new Error(result.error || "Local prices are unavailable.");
    return result;
  }
  window.StyleLiftCurrency = { currencies: CURRENCIES, chosen, get, prices, set };
})();
