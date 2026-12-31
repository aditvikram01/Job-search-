import ExcelJS from "exceljs";

/** Build an .xlsx in memory: { sheetName: [headerRow, ...rows] }. */
export async function makeWorkbook(sheets: Record<string, unknown[][]>): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  for (const [name, rows] of Object.entries(sheets)) {
    const ws = wb.addWorksheet(name);
    for (const r of rows) ws.addRow(r);
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export const SEED: Record<string, unknown[][]> = {
  "TMT Firms": [
    ["Outreach Desk seed (fake data)"],
    ["Name", "Firm", "Role", "City", "Email", "LinkedIn", "Warm lead", "Hook", "Website"],
    ["Alex Partner", "Example Law LLP", "Partner, TMT", "Bengaluru", "alex@examplelaw.in", "https://linkedin.com/in/alex", "Worked with", "Leads the telecom desk", "https://www.examplelaw.in"],
    ["Bo Associate", "Example Law LLP", "Senior Associate", "Bengaluru", "", "", "", "", ""],
    ["Cy Counsel", "Other & Co.", "Counsel", "Mumbai", "not an email", "", "yes", "", ""],
  ],
  "Legal Tech Founders": [
    ["Founder name", "Company", "What they do", "Email address"],
    ["Dee Founder", "ContractBot", "AI contract review", "dee@contractbot.ai"],
  ],
  Opportunities: [
    ["Title", "Organisation", "Type", "Deadline", "Link"],
    ["Summer internship", "Example Law LLP", "Internship", new Date(Date.UTC(2027, 0, 31)), "https://examplelaw.in/careers"],
    ["Tech law fellowship", "Policy Centre", "Fellowship", "Rolling", ""],
    ["Mystery thing", "Nobody", "Misc", "", ""],
  ],
};
