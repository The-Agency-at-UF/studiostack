import type { Metadata } from 'next'
import Link from 'next/link'
import { Accent, Blob, ButtonLink, Quote, Stat } from '../../../src/views/About/Site'

export const metadata: Metadata = { title: 'Spotlight: The Agency at UF' }

const facts = [
  ['Organization', 'The Agency at UF'],
  ['Location', 'Gainesville, Florida'],
  ['People', 'Student producers and desk admins'],
  ['Using', 'Inventory, Reservations, QR check-out, Reports, Statistics'],
]

const changes = [
  ['One inventory', 'Every item has a record with status, category and history, so nobody has to ask who has the good mic.'],
  ['Reservations with a calendar', 'Producers book ahead and see conflicts before they plan around gear that’s already out.'],
  ['QR at the desk', 'Each item carries a Studio Stack label. Scan it to check out, scan it to return.'],
  ['Reports that reach admins', 'Damaged or missing gear gets reported from the item page and tracked until it’s fixed.'],
]

export default function Spotlight() {
  return <>
    <section className="site-section article-head">
      <div className="site-wrap">
        <nav aria-label="Breadcrumb" className="breadcrumb"><Link href="/about/">Spotlights</Link><span aria-hidden="true">/</span><span aria-current="page">The Agency production desk</span></nav>
        <p className="eyebrow">Desk spotlight</p>
        <h1 className="display article-title"><Accent text="How The Agency’s production desk runs on Studio Stack." accent="production desk" /></h1>
        <p className="meta">The Agency at UF · Gainesville, FL <span aria-hidden="true">•</span> Spotlight template · draft copy</p>
      </div>
    </section>

    <section className="site-section compact" aria-label="Photo">
      <div className="site-wrap">
        <div className="photo">
          <Blob shape="a" palette="lilac" style={{ left: '-10%', top: '-20%', width: '48%', aspectRatio: '1' }} />
          <Blob shape="b" palette="warm" style={{ left: '38%', top: '26%', width: '40%', aspectRatio: '1' }} />
          <Blob shape="c" palette="purple" style={{ right: '-6%', top: '-26%', width: '40%', aspectRatio: '1' }} />
          <span className="demo-tag">Photo to shoot · the Agency gear cage</span>
        </div>
      </div>
    </section>

    <section className="site-section compact" aria-label="At a glance">
      <div className="site-wrap">
        <p className="eyebrow">At a glance</p>
        <div className="stats">
          <Stat value="[#]" label="student producers using the desk" />
          <Stat value="[#]" label="items in the shared inventory" />
          <Stat value="[#]" label="reservations this semester" />
          <Stat value="[#]" label="problem reports resolved" />
        </div>
        <p className="draft-note">Placeholder figures. Pull real numbers from the Studio Stack statistics page before publishing.</p>
      </div>
    </section>

    <section className="site-section">
      <div className="site-wrap story">
        <aside className="card facts">
          <h2>The desk</h2>
          <dl>{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
          <ButtonLink href="/login/">Reserve gear</ButtonLink>
        </aside>
        <article className="story-body">
          <h2>The challenge</h2>
          <p>Agency gear used to live in group chats, paper sign-out sheets and somebody’s memory. Producers found out a camera was gone when they showed up to grab it, and broken gear only surfaced mid-shoot.</p>
          <h2>What changed</h2>
          {changes.map(([t, b]) => <div key={t} className="change"><h3>{t}</h3><p>{b}</p></div>)}
          <figure className="pull-quote">
            <blockquote>“Placeholder pull quote from the desk lead about what changed once everything lived in one place.”</blockquote>
            <figcaption>Name Surname, Production desk lead</figcaption>
          </figure>
          <h2>What’s next</h2>
          <p>Printed QR labels on every item in the cage, and a semester usage report to guide what The Agency buys next.</p>
        </article>
      </div>
    </section>

    <section className="site-section">
      <div className="site-wrap">
        <h2 className="h2">From the people at the desk.</h2>
        <div className="grid-3 quotes">
          <Quote quote="“Placeholder — a producer on planning shoots around availability.”" name="Student name" role="Producer, The Agency at UF" />
          <Quote quote="“Placeholder — a team lead on keeping their crew’s gear straight.”" name="Student name" role="Team lead, The Agency at UF" />
          <Quote quote="“Placeholder — an admin on finally seeing usage numbers.”" name="Admin name" role="Desk admin, The Agency at UF" />
        </div>
      </div>
    </section>

    <section className="site-section band centered">
      <Blob shape="b" palette="lilac" style={{ left: '-8%', top: '-30%', width: 'min(40vw, 560px)', height: 'min(40vw, 560px)', opacity: .75 }} />
      <Blob shape="a" palette="warm" style={{ right: '-6%', bottom: '-30%', width: 'min(34vw, 480px)', height: 'min(34vw, 480px)', opacity: .7 }} />
      <div className="site-wrap stack">
        <h2 className="display"><Accent text="Run your next shoot like this." accent="like this." /></h2>
        <p className="lead">Reserve gear, scan it out, bring it back. The desk handles the rest.</p>
        <div className="actions"><ButtonLink href="/login/" variant="light">Reserve gear</ButtonLink><ButtonLink href="/about/product-tour/" variant="secondary">Take the product tour</ButtonLink></div>
      </div>
    </section>
  </>
}
