import { useEffect } from 'react'
import FooterBackground from './FooterBackground'
import './footer.css'

export default function FooterPage({ standalone = false }) {
  useEffect(() => {
    if (!standalone) return
    const prevTitle = document.title
    const prev = document.body.style.background
    document.title = '管我一下 — Footer'
    document.body.style.background = '#dfe4f2'
    return () => { document.body.style.background = prev; document.title = prevTitle }
  }, [standalone])

  return (
    <div className="footer-root">
    <footer className="footer" aria-label="Footer">
      <FooterBackground />
      <div className="jobs">
        <span className="tag">have a fresh idea?</span>
        <span className="headline job-title">imagination<br />meets craft</span>
        <div className="footer-nav">
          <span>Made</span>
          <span>Story</span>
          <span>In the lab</span>
          <span>Say hey</span>
        </div>
      </div>
      <div className="logo" role="img" aria-label="管我一下 Studio logo">
        <img src="/logo.svg" alt="" />
      </div>
      <div className="contact">
        <span className="tag">say hey</span>
        <div className="headline contact-links">
          <span>let’s team up!</span>
          <span>bring us your idea*</span>
        </div>
        <p className="note">*good things start with one spark. let’s make yours.</p>
        <div className="socials">
          <span aria-label="LinkedIn"><img src="/linkedin.svg" alt="" width="35" height="35" /></span>
          <span aria-label="Instagram"><img src="/instagram.svg" alt="" width="35" height="35" /></span>
          <span aria-label="TikTok"><img src="/tiktok.svg" alt="" width="35" height="35" /></span>
        </div>
      </div>
    </footer>
    </div>
  )
}
