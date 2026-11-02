import { FileUp, ScanLine, ListChecks, ChartNoAxesColumnIncreasing } from "lucide-react";

const STEPS = [
  { label: "Nahrát", text: "Každá nabídka ve svém formátu.", detail: "PDF / XLSX / CSV", icon: FileUp },
  { label: "Vytěžit", text: "Položky, ceny a jednotky získají řád.", detail: "Dokument → data", icon: ScanLine },
  { label: "Ověřit", text: "Nejasné shody projdou vaší kontrolou.", detail: "S vaším potvrzením", icon: ListChecks },
  { label: "Porovnat", text: "Srovnatelné nabídky vedle sebe.", detail: "Podklady pro rozhodnutí", icon: ChartNoAxesColumnIncreasing },
];

export function ProcessRail() {
  return (
    <div className="si-process">
      <div className="si-process-intro">
        <div><p className="si-l-eyebrow">Jeden srozumitelný postup</p><h2 id="how-title" className="si-l-h2">Od nabídky k přehledu.</h2></div>
        <p className="si-l-lede">Čtyři kroky. Jasné podklady.<br />Rozhodnutí ve vašich rukou.</p>
      </div>
      <ol className="si-process-flow">
        {STEPS.map(({ label, text, detail, icon: Icon }, index) => (
          <li key={label}>
            <div className="si-process-track" aria-hidden="true"><span>0{index + 1}</span><i /><Icon strokeWidth={1.5} /></div>
            <h3>{label}</h3><p>{text}</p><span className="si-process-detail">{detail}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}
