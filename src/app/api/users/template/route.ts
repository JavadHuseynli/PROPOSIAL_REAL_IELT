import { NextResponse } from "next/server";
import * as XLSX from "xlsx";

export async function GET() {
  const data = [
    { "Ad Soyad": "Məmmədova Nigar Elçin", "FIN": "3NM4521", "Qrup": "T23a" },
    { "Ad Soyad": "Əliyev Elvin Rauf", "FIN": "8EA7634", "Qrup": "T23b" },
  ];
  const ws = XLSX.utils.json_to_sheet(data);
  ws["!cols"] = [{ wch: 34 }, { wch: 12 }, { wch: 12 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Telebeler");
  const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
  return new NextResponse(buf, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": "attachment; filename=telebe-shablon.xlsx",
    },
  });
}
