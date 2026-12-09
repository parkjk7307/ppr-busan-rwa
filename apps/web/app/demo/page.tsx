// 데모 안내(라이브 데모 live-demo 브랜치에만, DECISIONS D-LIVE-4). 실제 흐름과 데모 흐름, 데모 계정, 샘플 파일. 모의 띠의 "데모 안내"에서 옴
import Link from 'next/link';
import { COPY, t } from '../../lib/copy';
import { WEB_CONFIG } from '../../lib/config';

const d = COPY.demo;

function Steps({ items }: { items: readonly string[] }) {
  return <ol className="demo-steps">{items.map((s) => <li key={s}>{s}</li>)}</ol>;
}

export default function DemoGuidePage() {
  return (
    <section className="demo-page" aria-labelledby="demo-title" data-testid="demo-guide">
      <header className="demo-head">
        <h1 id="demo-title" className="page-title">{d.title}</h1>
        <p className="demo-lead">{d.lead}</p>
      </header>

      <h2 className="demo-h2">{d.tryTitle}</h2>
      <div className="demo-cards">
        <article className="demo-card" data-testid="demo-firm">
          <h3>{d.firmTitle}</h3>
          <Steps items={d.firmSteps} />
        </article>
        <article className="demo-card" data-testid="demo-holder">
          <h3>{d.holderTitle}</h3>
          <Steps items={d.holderSteps} />
          <p className="demo-links"><a href={d.holderFileHref} download>{d.holderFile}</a> · <span>{d.holderPassword}</span></p>
        </article>
        <article className="demo-card" data-testid="demo-anyone">
          <h3>{d.anyoneTitle}</h3>
          <Steps items={d.anyoneSteps} />
          <p className="demo-links"><a href={d.anyoneFileHref} download>{d.anyoneFile}</a> · <Link href="/verify">{d.anyoneGo}</Link></p>
        </article>
      </div>

      <h2 className="demo-h2">{d.flowTitle}</h2>
      <div className="demo-table-wrap">
        <table className="demo-table" data-testid="demo-flow">
          <thead><tr>{d.flowHead.map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
          <tbody>
            {d.flowRows.map(([step, real, demo]) => (
              <tr key={step}><th scope="row">{step}</th><td>{real}</td><td>{demo}</td></tr>
            ))}
          </tbody>
        </table>
      </div>

      <h2 className="demo-h2">{d.noteTitle}</h2>
      <ul className="demo-notes">
        {d.notes.map((n) => <li key={n}>{t(n, { program: WEB_CONFIG.addresses.program })}</li>)}
      </ul>
    </section>
  );
}
