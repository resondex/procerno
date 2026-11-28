import { NextResponse } from "next/server";
import ExcelJS from "exceljs";
import { z } from "zod";
import { requireAuth } from "@/lib/auth";

// Caps sit far above what the dashboard's own buttons send (its largest
// tables run to a few hundred rows of a few dozen short columns); they only
// stop a body that would make the server build an enormous file.
const MAX_ROWS = 50_000;
const MAX_COLS = 500;
const MAX_CELL = 100_000;
const MAX_CELLS = 2_000_000;
const Cell = z.union([z.string().max(MAX_CELL), z.number(), z.boolean(), z.null()]);
const ExportBody = z
  .object({
    sheet: z.string().max(500).optional(),
    header: z.array(z.union([z.string().max(MAX_CELL), z.number()])).max(MAX_COLS).optional(),
    rows: z.array(z.array(Cell).max(MAX_COLS)).max(MAX_ROWS).optional(),
  })
  .refine((b) => (b.rows ?? []).reduce((n, r) => n + r.length, 0) <= MAX_CELLS, {
    message: "too many cells",
  });

/** Turn a table the workbench is already showing into a styled .xlsx.
 * The client posts exactly what's on screen, so the file and the view can
 * never disagree. */
export async function POST(req: Request) {
  const auth = await requireAuth();
  if (auth instanceof NextResponse) return auth;
  const parsed = ExportBody.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "invalid export" },
      { status: 400 }
    );
  }
  const body = parsed.data;
  const header = body.header ?? [];
  const rows = body.rows ?? [];
  if (header.length === 0) {
    return NextResponse.json({ error: "header required" }, { status: 400 });
  }
  const wb = new ExcelJS.Workbook();
  wb.creator = "Procerno";
  const ws = wb.addWorksheet((body.sheet ?? "Data").slice(0, 28));
  ws.addRow(header);
  const head = ws.getRow(1);
  head.font = { bold: true, color: { argb: "FFFFFFFF" }, size: 11 };
  head.fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FF5B7E92" },
  };
  head.alignment = { vertical: "middle" };
  head.height = 20;
  for (const r of rows) ws.addRow(r);
  ws.columns.forEach((col, i) => {
    const widest = Math.max(
      String(header[i] ?? "").length,
      ...rows.map((r) => String(r[i] ?? "").length)
    );
    col.width = Math.min(Math.max(widest + 3, 10), 52);
  });
  ws.views = [{ state: "frozen", ySplit: 1 }];
  ws.autoFilter = {
    from: { row: 1, column: 1 },
    to: { row: 1, column: header.length },
  };
  const buf = await wb.xlsx.writeBuffer();
  return new NextResponse(buf as ArrayBuffer, {
    headers: {
      "Content-Type":
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${(body.sheet ?? "export").replace(/[^a-z0-9_]+/gi, "_")}.xlsx"`,
    },
  });
}
