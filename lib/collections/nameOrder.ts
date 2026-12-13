/**
 * A plain string whose code-unit order matches `localeCompare(…, "en", {numeric: true})`
 * for names. Convex functions do not ship the browser's collation tables, so the
 * part that names use is written out here. The test compares it with the real one.
 */

/** Letters that have their own place, in order: Latin, Greek, Cyrillic, Georgian, Armenian, Hebrew, Arabic. */
const LETTERS = "ـaẚⱥɐɑɒbʙƀɓƃcȼƈɕdʥʤɖɗƌȡẟeɇǝəɛɘɚɜɝɞʚɤfʩƒgɡɢǥɠʛɣƣhʜƕɦɧiıɪɨɩjȷɉʝɟʄkƙʞlʟƚɫɬɭȴɮƛʎmɱnɴɲƞɳȵŋoɶɔɵɷȣpƥɸqʠɋĸrʀɍɹɺɻɼɽɾɿʁsʂȿẜẝʃƪʅʆtʨʧŧⱦƫƭʈȶʇuʉɥʮʯɯɰʊvʋỽʌwʍxyʏɏƴỿȝzƶȥʐʑɀʒƹƺʓþƿƻƨƽƅʔɂŉʕʡʢʖǀǁǂǃʗʘʬʭαβγδεϝͷϛζͱηθιϳκϗλμνξοπϻϟϙρϼσͼͻͽτυφχψωϡͳϸϣϥϧϩϫϭϯаәӕбвгғӻҕӷдԁђԃҙеєжԫҗзԅԑѕӡԇиҋійјкқӄҡҟҝԟԛлӆԯԓԡљԉԕмӎнԩӊңӈԣҥњԋоөпԥҧҁрҏԗсԍҫтԏҭћуүұѹфхӽӿҳһԧѡѿѽѻцҵчԭҷӌҹҽҿџшщъыьҍѣэюяԙѥѧѫѩѭѯѱѳѵҩԝӏაბგდევზჱთიკლმნჲოპჟრსტჳუფქღყშჩცძწჭხჴჯჰჵჶჷჸჹჺჽჾჿաՠբգդեևզէըթժիլխծկհձղճմյնշոչպջռսվտրցւփքօֆՙאבגדהוזחטיכלמנסעפצקרשתءٵٶٷٸآأٲٱؤإٳئاٮبٻپڀةتثٹٺټٽٿجڃڄچڿڇحخځڂڅدذڈډڊڋڌڍڎڏڐرزڑڒړڔڕږڗژڙسشښڛڜصضڝڞطظڟعغڠفڡڢڣڤڥڦٯقڧڨكکڪګڬڭڮگڰڱڲڳڴػؼلڵڶڷڸمنںڻڼڽڹهھہۃەوۄۅۆۇۈۉۊۋۏىيیۍێېۑؽؾؿؠے";
/** Letters and marks that sort with others until everything else is equal: the letter, then what it reads as. */
const READS_AS = "ªa æae ǽae ǣae đd ðd ȸdb ǳdz ʣdz ǆdz ħh ĳij łl ŀl ǉlj ỻll ʪls ʫlz ǌnj ºo øo ǿo œoe ȹqp ſs ẛs ßss ƾts ʦts ƍzw ϐβ ϵε ϑθ ͺι ϰκ µμ ϖπ ϱρ ϲσ ςσ ϒυ ϓυ ϔυ ϕφ ґг ჼნ ךכ םמ ןנ ףפ ץצ ٴء ‑‐ …... ‘' ’' ‚' ‛' “\" ”\" „\"";
/** Marks and symbols, in order. They sort before digits, and digits before letters. */
const MARKS = " _‗-‐‒–—―,;:!¡?¿.·'‹›\"«»()[]{}§¶@*/\\&#%‰†‡•′″`´^¯¨¸°©®+±÷×<=>¬|¦~¤¢$£¥€№";
/** Accents, in order. They only settle names that are otherwise equal. */
const ACCENTS = "\u0332\u0313\u0314\u0301\u0300\u0306\u0302\u030c\u030a\u0342\u0308\u030b\u0303\u0307\u0338\u0327\u0328\u0304\u030d\u0316\u0336\u0335\u0305\u0309\u030f\u0310\u0311\u031b\u0321\u0322\u0323\u0324\u0325\u0326\u032d\u032e\u0330\u0331\u0334\u0339";

const KEY_LENGTH = 160, FIRST_LETTER = 0x100, FIRST_ACCENT = 0xc0;
const places = new Map<string, string>();
[...LETTERS].forEach((letter, i) => places.set(letter, String.fromCharCode(FIRST_LETTER + i)));
[...MARKS].forEach((mark, i) => places.set(mark, String.fromCharCode(2 + i)));
for (const [letter, ...reads] of READS_AS.split(" ").map(pair => [...pair])) places.set(letter, reads.map(part => places.get(part)).join(""));
const readsAs = new Set(READS_AS.split(" ").map(pair => [...pair][0]));
const accents = new Map([...ACCENTS].map((accent, i) => [accent, String.fromCharCode(FIRST_ACCENT + i)]));

function letterPlace(letter: string) {
  const known = places.get(letter);
  if (known !== undefined) return known;
  if (/\p{Z}/u.test(letter)) return places.get(" ")!;
  if (/[\p{P}\p{S}]/u.test(letter)) return `\u00e0${letter}`; // A symbol without a place still comes before digits.
  // An accented letter sorts with its plain form. Other scripts are already in order.
  return [...letter.normalize("NFD").replace(/\p{M}/gu, "")].map(part => places.get(part) ?? part).join("");
}

export function sortKey(value: string): string {
  const text = value.normalize("NFC").slice(0, KEY_LENGTH), lower = text.toLowerCase();
  let primary = "";
  for (const part of lower.match(/\d+|\D/gu) ?? []) {
    if (!/^\d/.test(part)) { primary += letterPlace(part); continue; }
    const digits = part.replace(/^0+(?=\d)/, "");
    // Length first, so 9 < 10 without padding every number.
    primary += `\u00f0${String.fromCharCode(48 + Math.min(digits.length, 70))}${digits}`;
  }
  // Accents, then lower case before upper, settle names that are otherwise equal.
  // Every letter counts the same here, so only where the accents are matters.
  const marked = [...lower.normalize("NFD")].map(part => /\p{M}/u.test(part) ? accents.get(part) ?? part : readsAs.has(part) ? `${" ".repeat(places.get(part)!.length)}${accents.get("\u0338")}` : " ").join("").trimEnd();
  const upper = [...text].map(c => c === c.toLowerCase() ? "0" : "1").join("");
  return `${primary}\u0001${marked}\u0001${/1/.test(upper) ? upper : ""}`;
}
