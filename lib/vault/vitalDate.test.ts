import {expect,test} from "vitest";
import {fillDate, sourceTypeHint} from "./vitalDate";

test("parse dates conservatively without replacing existing components",()=>{
 for(const [original,expected] of [
  ["14 September 1823",{year:1823,month:9,day:14,formal:"+1823-09-14"}],
  ["Jan 1909",{year:1909,month:1,formal:"+1909-01"}],
  ["1900",{year:1900,formal:"+1900"}],
  ["about 1823",{year:1823,approximate:true,formal:"A+1823"}],
  ["1830-1840",{}],["BET 1820 AND 1830",{}],["29 February 1900",{}],
 ] as const) expect(fillDate({original})).toEqual({original,...expected});
 expect(fillDate({original:"1820",year:1821})).toEqual({original:"1820",year:1821});
});
test("parish register hint is advisory",()=>{
 expect(sourceTypeHint("England, Dorset, Parish Registers, 1538-2001","land")).toBe("church_record");
 expect(sourceTypeHint("England, Dorset, Parish Registers","church_record")).toBeUndefined();
});

test("both AI guides describe the same identity boundary",async()=>{
 const llms=await import("../../app/llms.txt/route");
 const ai=await import("../../app/ai.txt/route");
 for(const guide of [llms,ai]) expect(await guide.GET().text()).toContain("Correct identity and vitals on confirmed deceased AI imports only. Preserve owner edits and living status.");
});
