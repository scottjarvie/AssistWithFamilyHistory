import { expect, test } from "vitest";
import { sortKey } from "./nameOrder";

const browser = new Intl.Collator("en", { numeric: true });
const ours = (a: string, b: string) => { const left = sortKey(a), right = sortKey(b); return left < right ? -1 : left > right ? 1 : 0; };
const expectSameOrder = (names: string[]) => expect([...names].sort(ours)).toEqual([...names].sort(browser.compare));

test("names keep the order the browser gave them", () => {
  expectSameOrder(["Zoë", "zoe", "Zoe", "Émile Roy", "Emile Roy", "emile ray", "Story 10", "Story 9", "Story 09b",
    "O'Neil", "O’Neil", "ONeil", "O Neil", "de la Cruz", "De La Cruz", "Anne-Marie", "Anne Marie", "Annemarie", "", "(Unknown)", "“Quoted”",
    "1820 House", "Åsa", "Asa", "Asb", "Provo, Utah", "Provo", "Provo Utah", "Ward 2, Leeds", "Ward 12, Leeds", "z", "A.", "A"]);
});

test("places written with letters of their own stay beside their neighbours", () => {
  expect(["Zürich", "Østfold", "Paris", "Ærø", "Berlin", "Oslo", "Aalborg"].sort(ours)).toEqual(["Aalborg", "Ærø", "Berlin", "Oslo", "Østfold", "Paris", "Zürich"]);
  expectSameOrder(["Ærø", "Aero", "Æble", "Aeb", "Afton", "Østfold", "Ostend", "Osten", "Oz", "Ørsted", "ørsted", "Orsted", "Straße", "Strasse", "Strast", "Łódź", "Lodz", "Lodi", "Lund",
    "Đakovo", "Dakota", "Derby", "Œuilly", "Oder", "Ofen", "Þingvellir", "Zwolle", "Thor", "Izmir", "İzmir", "Irvine", "Iğdır", "Igdir", "Ħamrun", "Hampton", "Århus", "Ängelholm", "Öland"]);
  expectSameOrder(["Йошкар", "Иркутск", "Киев", "Їжак", "Ёлка", "Елец", "Жуков", "Ґанок", "Гродно", "Дон", "Αθήνα", "Άργος", "Βόλος", "Πάτρα", "Σπάρτη", "חיפה", "ירושלים", "תל אביב", "بغداد", "القاهرة", "Zagreb", "東京", "서울"]);
});

test("random names agree too", () => {
  let seed = 7;
  const next = (below: number) => (seed = (seed * 48271) % 2147483647) % below;
  const alphabets = ["abeostnzAEOZ", "æøåäößłđœéèêëüñçæøÆØÅÞþðíıŋ", "абвгдеёжзийклмнпрстуфхцчшщъыьэюяіїєґ", "αβγδεζηθικλμνξοπρσςτυφχψωάέή", "   '’-.,0123"];
  const names = Array.from({ length: 4_000 }, (_, i) => {
    const letters = [...alphabets[i % 4 === 2 ? 2 : i % 4 === 3 ? 3 : 1] + alphabets[0] + alphabets[4]];
    return Array.from({ length: 1 + next(7) }, () => letters[next(letters.length)]).join("");
  });
  const wrong = names.slice(1).flatMap((name, i) => Math.sign(ours(names[i], name)) === Math.sign(browser.compare(names[i], name)) ? [] : [[names[i], name]]);
  expect(wrong).toEqual([]);
  // Close neighbours: one letter apart.
  for (const name of names.slice(0, 1_500)) {
    const at = next(name.length), other = name.slice(0, at) + [...alphabets[1]][next(24)] + name.slice(at + 1);
    expect([name, other, Math.sign(ours(name, other))]).toEqual([name, other, Math.sign(browser.compare(name, other))]);
  }
});
