import type { Metadata } from 'next'
import { Accent, Blob, Bullets, ButtonLink, Phone } from '../../../src/views/About/Site'
import type { PhoneScreen } from '../../../src/views/About/Site'

export const metadata: Metadata = { title: 'Product tour' }

const rows: { id: string; n: string; title: string; body: string; bullets: string[]; screen: PhoneScreen; palette: 'purple' | 'warm' | 'lilac' }[] = [
  { id: 'book', n: '01', title: 'Book gear in four steps.', body: 'Pick dates, choose items, add your team, confirm. Gear that’s already booked stays visible but can’t be picked.', bullets: ['See what’s free for your dates', 'Quantities for cards, cables and batteries', 'Conflicts blocked before they happen'], screen: 'book', palette: 'purple' },
  { id: 'scan', n: '02', title: 'Scan it out. Scan it back.', body: 'Scan each item at pickup. Studio Stack checks it off the booking and keeps the camera open for the next one.', bullets: ['Checklist of everything on the booking', 'Type a code if a label is damaged', 'Same flow for returns'], screen: 'scan', palette: 'warm' },
  { id: 'report', n: '03', title: 'Spot a problem? Report it on the spot.', body: 'Flag broken or missing gear from the item page, so the next crew doesn’t find out mid-shoot.', bullets: ['Pick what’s wrong, add a note', 'Attach a photo', 'Tracked until it’s resolved'], screen: 'report', palette: 'purple' },
  { id: 'admin', n: '04', title: 'Run the desk from your phone.', body: 'Admins see what’s going out, what’s coming back and what’s overdue today, plus every open report.', bullets: ['Today’s pickups and returns', 'Overdue items flagged in red', 'Open reports one tap away'], screen: 'admin', palette: 'lilac' },
]

const steps = [
  ['1', 'Reserve', 'Pick your dates and add the gear you need. It shows up on the shared calendar.'],
  ['2', 'Scan at pickup', 'Scan each label at the desk to check it out to you.'],
  ['3', 'Scan to return', 'Bring it back, scan it in. Something wrong? Report it right there.'],
]

export default function ProductTour() {
  return <>
    <section className="site-section hero">
      <Blob shape="c" palette="warm" style={{ left: '-14%', bottom: '-10%', width: 'min(40vw, 560px)', height: 'min(40vw, 560px)', opacity: .7 }} />
      <div className="site-wrap split">
        <div className="hero-copy">
          <p className="eyebrow">Product tour</p>
          <h1 className="display"><Accent text="Scan it. Grab it. Go." accent="Go." /></h1>
          <p className="lead">Every item at the desk has a QR label. Open your camera, scan, and Studio Stack takes it from there: check-outs, returns and reports without the line.</p>
          <div className="actions"><ButtonLink href="/login/">Open Studio Stack</ButtonLink><ButtonLink href="#scan" variant="secondary">How QR labels work</ButtonLink></div>
          <p className="fine">Sign in with your organization’s login.</p>
        </div>
        <div className="hero-stage pair">
          <Blob shape="a" palette="purple" style={{ inset: '8% 0 0 4%', width: '96%', aspectRatio: '1' }} />
          <Phone screen="book" className="phone-back" />
          <Phone screen="scan" className="phone-front" />
        </div>
      </div>
    </section>

    <section className="site-section tour">
      <div className="site-wrap">
        {rows.map((r, i) => <div key={r.id} id={r.id} className={`tour-row ${i % 2 ? 'flip' : ''}`}>
          <div className="tour-copy">
            <span className="index big">{r.n}</span>
            <h2 className="h2">{r.title}</h2>
            <p className="lead">{r.body}</p>
            <Bullets items={r.bullets} />
          </div>
          <div className="tour-stage">
            <Blob shape={i % 2 ? 'b' : 'c'} palette={r.palette} style={{ inset: '14% 4% 4% 4%', opacity: .85 }} />
            <Phone screen={r.screen} />
          </div>
        </div>)}
      </div>
    </section>

    <section className="site-section band">
      <Blob shape="a" palette="lilac" style={{ right: '-10%', top: '-30%', width: 'min(44vw, 620px)', height: 'min(44vw, 620px)', opacity: .8 }} />
      <div className="site-wrap">
        <p className="eyebrow on-band">How it works</p>
        <h2 className="h2">From request to return in three steps.</h2>
        <ol className="grid-3 steps">
          {steps.map(([n, t, b]) => <li key={n} className="step"><span className="index big">{n}</span><h3>{t}</h3><p>{b}</p></li>)}
        </ol>
      </div>
    </section>

    <section className="site-section centered cta">
      <Blob shape="c" palette="purple" style={{ left: '-4%', top: '12%', width: 'min(40vw, 560px)', height: 'min(40vw, 560px)' }} />
      <Blob shape="b" palette="warm" style={{ right: '-4%', top: '18%', width: 'min(36vw, 520px)', height: 'min(36vw, 520px)', opacity: .85 }} />
      <div className="site-wrap stack">
        <p className="eyebrow">Try it at the desk</p>
        <h2 className="display"><Accent text="Your phone is the sign-out sheet now." accent="sign-out sheet" /></h2>
        <div className="actions"><ButtonLink href="/login/" variant="light">Open Studio Stack</ButtonLink><ButtonLink href="/about/" variant="secondary">Back to overview</ButtonLink></div>
      </div>
    </section>
  </>
}
