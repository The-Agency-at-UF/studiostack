import type { Metadata } from 'next'
import Link from 'next/link'
import { Accent, Blob, ButtonLink, Phone, Quote, Stat } from '../../src/views/About/Site'

export const metadata: Metadata = { title: { absolute: 'Studio Stack | The shared production desk' } }

const features = [
  ['01', 'Track every asset', 'Every camera, mic, light and cable in one inventory, with status, category and history.', '/about/product-tour/#admin'],
  ['02', 'Reserve ahead', 'Book gear for a shoot date and spot conflicts on the calendar before they happen.', '/about/product-tour/#book'],
  ['03', 'Scan to check out', 'Every item carries a QR label. Scan it with your phone to check out or return.', '/about/product-tour/#scan'],
  ['04', 'Report problems', 'Broken, missing or acting up? File a report from the item page so admins can fix it.', '/about/product-tour/#report'],
  ['05', 'Teams and roles', 'Organize students into teams. Admins manage users, access and approvals.', '/about/product-tour/#admin'],
  ['06', 'Usage statistics', 'See which gear gets used, which sits on the shelf, and what to buy next.', '/about/product-tour/#admin'],
]

const faqs = [
  ['Who can use Studio Stack?', 'Any agency, studio or student media team that shares production gear. Members sign in with their organization’s login, and admins control access.'],
  ['How does QR check-out work?', 'Every item has a Studio Stack QR label. Scan it with your phone’s camera to open the item, then check it out or return it.'],
  ['What if something breaks?', 'Report it from the item page. Admins get the report and track it until it’s resolved.'],
  ['Can I reserve gear in advance?', 'Yes. Pick your dates, add items to a reservation, and see it on the shared calendar.'],
  ['What can admins see?', 'Inventory status, reservations, open reports and usage statistics across every team.'],
]

export default function AboutHome() {
  return <>
    <section className="site-section hero">
      <Blob shape="a" palette="purple" style={{ right: '-6%', top: '4%', width: 'min(52vw, 720px)', height: 'min(52vw, 720px)' }} />
      <Blob shape="c" palette="warm" style={{ left: '-14%', bottom: '-14%', width: 'min(36vw, 520px)', height: 'min(36vw, 520px)', opacity: .85 }} />
      <div className="site-wrap split">
        <div className="hero-copy">
          <p className="eyebrow">For agencies, studios and student media</p>
          <h1 className="display"><Accent text="Every camera, mic and light. One desk." accent="One desk." /></h1>
          <p className="lead">Studio Stack is the shared production desk for agencies and studios. Reserve gear, check it in and out, flag problems, and see how production resources get used.</p>
          <div className="actions"><ButtonLink href="/login/">Reserve gear</ButtonLink><ButtonLink href="/about/product-tour/" variant="secondary">See how it works</ButtonLink></div>
          <ul className="chips" aria-label="What Studio Stack covers">{['Track', 'Reserve', 'Check out', 'Report'].map(c => <li key={c}>{c}</li>)}</ul>
        </div>
        <div className="hero-stage">
          <Phone screen="home" />
          <div className="float-card float-report" aria-hidden="true"><span className="float-icon danger">!</span><span><b>Report filed · Aputure 300d</b><small>Fan noise · admins notified</small></span></div>
          <div className="float-card float-checkin" aria-hidden="true"><span className="float-icon ok">✓</span><span><b>Checked in · Zoom H6</b><small>Scanned by QR · just now</small></span></div>
          <div className="float-card float-reserved" aria-hidden="true"><span className="float-icon dot" /><span><b>Reserved · Lobby Interview</b><small>Mon, Oct 19 · 3 items</small></span></div>
        </div>
      </div>
    </section>

    <section className="site-section compact" aria-label="Why Studio Stack">
      <div className="site-wrap stats">
        <Stat value="QR" label="Scan a label to check gear in or out. No sign-out sheet." />
        <Stat value="Live" label="See what’s available, reserved or out before you plan the shoot." />
        <Stat value="One" label="Inventory for every camera, mic, light and cable at the desk." />
        <Stat value="Stats" label="Admins see what gets used, when, and by which team." />
      </div>
    </section>

    <section className="site-section centered">
      <Blob shape="b" palette="lilac" style={{ left: '30%', top: '6%', width: 'min(44vw, 600px)', height: 'min(44vw, 600px)', opacity: .55 }} />
      <div className="site-wrap stack">
        <p className="eyebrow">One production desk</p>
        <h2 className="h2 wide"><Accent text="Stop chasing gear through group chats and sign-out sheets." accent="group chats" /></h2>
        <p className="lead">Reservations, check-outs, returns and problem reports live in one place, so students get what they need and admins know where everything is.</p>
      </div>
    </section>

    <section className="site-section">
      <div className="site-wrap">
        <div className="section-head">
          <div><p className="eyebrow">What it does</p><h2 className="h2">Everything the desk does, in one place.</h2></div>
          <p className="muted">Built around how agency teams actually produce: shared gear, rotating crews, tight turnarounds.</p>
        </div>
        <div className="grid-3">
          {features.map(([i, t, b, href]) => <article key={i} className="card feature">
            <span className="index">{i}</span><h3>{t}</h3><p>{b}</p><Link href={href}>Learn more <span aria-hidden="true">→</span></Link>
          </article>)}
        </div>
      </div>
    </section>

    <section className="site-section" aria-label="Product demo">
      <div className="site-wrap">
        <div className="demo">
          <Blob shape="a" palette="warm" style={{ left: '-8%', bottom: '-30%', width: '48%', aspectRatio: '1' }} />
          <Blob shape="c" palette="lilac" style={{ right: '-8%', top: '-30%', width: '42%', aspectRatio: '1' }} />
          <span className="demo-tag">Product demo · video coming soon</span>
          <span className="play" aria-hidden="true" />
          <h2>Watch the walkthrough</h2>
          <p>Reserve → scan → return, start to finish.</p>
        </div>
      </div>
    </section>

    <section className="site-section">
      <div className="site-wrap">
        <p className="eyebrow">From the desk</p>
        <h2 className="h2">What producers say.</h2>
        <div className="grid-3 quotes">
          <Quote quote="“Placeholder — a student producer on booking gear for a shoot.”" name="Student name" role="Producer, [Agency name]" />
          <Quote quote="“Placeholder — someone on scanning gear out with their phone.”" name="Student name" role="Videographer, [Agency name]" />
          <Quote quote="“Placeholder — a desk admin on knowing where everything is.”" name="Admin name" role="Production desk, [Agency name]" />
        </div>
      </div>
    </section>

    <section className="site-section centered" id="faq">
      <div className="site-wrap stack">
        <p className="eyebrow">FAQ</p>
        <h2 className="h2">Questions, answered.</h2>
        <div className="faq">
          {faqs.map(([q, a], i) => <details key={q} open={i === 0}><summary>{q}</summary><p>{a}</p></details>)}
        </div>
      </div>
    </section>

    <section className="site-section centered cta">
      <Blob shape="b" palette="purple" style={{ left: '-6%', top: '10%', width: 'min(42vw, 620px)', height: 'min(42vw, 620px)' }} />
      <Blob shape="a" palette="warm" style={{ right: '-4%', top: '20%', width: 'min(38vw, 560px)', height: 'min(38vw, 560px)', opacity: .85 }} />
      <div className="site-wrap stack">
        <p className="eyebrow">Ready when you are</p>
        <h2 className="display"><Accent text="Your next shoot starts at the desk." accent="at the desk." /></h2>
        <div className="actions"><ButtonLink href="/login/" variant="light">Reserve gear</ButtonLink><ButtonLink href="/about/product-tour/" variant="secondary">Take the product tour</ButtonLink></div>
      </div>
    </section>
  </>
}
