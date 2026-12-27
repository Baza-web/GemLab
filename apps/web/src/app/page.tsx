const products = [
{number:"01",name:"Gem Traders",eyebrow:"Inventory · Research · Trading",description:"Bring every stone, parcel, supplier and stock movement into one beautifully organised workspace.",status:"IN DEVELOPMENT",symbol:"✳",className:"gemlog-product-traders"},
{number:"02",name:"Gem Marketplace",eyebrow:"Discover · Connect · Trade",description:"A public destination for discovering gemstones from approved, verified business sellers around the world.",status:"IN DEVELOPMENT",symbol:"◇",className:"gemlog-product-market"},
{number:"03",name:"Gem Lab OS",eyebrow:"Laboratory · Reports · Certificates",description:"The existing laboratory foundation for sample intake, gemstone examination, certificate workflows and public verification.",status:"EXISTING LAB PLATFORM",symbol:"⌬",className:"gemlog-product-lab"}
];
export default function HomePage() {
return <main className="gemlog-shell">
<nav className="gemlog-nav" aria-label="Main navigation">
<a className="gemlog-brand" href="/" aria-label="GemLog home"><span className="gemlog-brand-mark">G</span><span>GEM<span className="gemlog-brand-light">LOG</span></span></a>
<div className="gemlog-nav-links"><a href="#ecosystem">Ecosystem</a><a href="#about">About GemLog</a><a href="/verify">Certificate verification</a></div>
<a className="gemlog-nav-cta" href="/verify">Verify a gem <span>↗</span></a>
</nav>
<section className="gemlog-hero" id="about">
<div className="gemlog-hero-copy">
<div className="gemlog-kicker"><span/> THE GEMSTONE BUSINESS ECOSYSTEM</div>
<h1>Every gem has<br/>a <em>story.</em> Give it<br/>a place to grow.</h1>
<p className="gemlog-hero-description">One connected workspace for gemstone traders, laboratories and the global gemstone community. From the first inventory record to the final certificate and marketplace listing.</p>
<div className="gemlog-hero-actions"><a className="gemlog-button-primary" href="#ecosystem">Explore the ecosystem <span>↓</span></a><a className="gemlog-button-secondary" href="/verify">Verify a certificate <span>↗</span></a></div>
<div className="gemlog-hero-note"><span className="gemlog-live-dot"/> BUILT FOR THE BUSINESS OF GEMS</div>
</div>
<div className="gemlog-hero-art" aria-label="Abstract gemstone illustration">
<div className="gemlog-orbit gemlog-orbit-one"/><div className="gemlog-orbit gemlog-orbit-two"/><div className="gemlog-gem-glow"/>
<div className="gemlog-gem"><div className="gemlog-gem-facet gemlog-facet-a"/><div className="gemlog-gem-facet gemlog-facet-b"/><div className="gemlog-gem-facet gemlog-facet-c"/><div className="gemlog-gem-facet gemlog-facet-d"/></div>
<div className="gemlog-art-label gemlog-art-label-top"><span>01 / 03</span> ONE CONNECTED WORLD</div><div className="gemlog-art-label gemlog-art-label-bottom">GEMSTONE INTELLIGENCE <span>✦</span></div>
</div><div className="gemlog-hero-index">G / 001 <span>GLOBAL GEMSTONE PLATFORM</span></div>
</section>
<section className="gemlog-intro" id="ecosystem"><div><div className="gemlog-section-kicker">THE GEMLOG ECOSYSTEM</div><h2>Three specialist tools.<br/><em>One connected journey.</em></h2></div><p>Choose the workspace that fits your business. Shared foundations keep your people, gemstone records and workflows connected—with access controlled by your business permissions.</p></section>
<section className="gemlog-products" aria-label="GemLog products">{products.map(product=><article className={`gemlog-product-card ${product.className}`} key={product.number}>
<div className="gemlog-product-top"><span className="gemlog-product-number">{product.number} / 03</span><span className="gemlog-product-symbol" aria-hidden="true">{product.symbol}</span></div>
<div className="gemlog-product-content"><div className="gemlog-product-eyebrow">{product.eyebrow}</div><h3>{product.name}</h3><p>{product.description}</p></div>
<div className="gemlog-product-bottom"><span className="gemlog-status"><i/> {product.status}</span>{product.number==="03"?<a href="/verify" aria-label="Open certificate verification">Explore <span>↗</span></a>:<span className="gemlog-product-soon">COMING IN ROADMAP</span>}</div>
</article>)}</section>
<section className="gemlog-marketplace"><div className="gemlog-marketplace-mark">◇</div><div><div className="gemlog-section-kicker">A MARKETPLACE BUILT ON TRUST</div><h2>Open to discover.<br/><em>Verified to sell.</em></h2><p>Anyone will be able to explore public gemstone listings. Businesses can manage private inventory independently; marketplace publishing is reserved for sellers approved by the GemLog review team.</p></div><div className="gemlog-marketplace-rule"><span>PUBLIC DISCOVERY</span><b>+</b><span>SELLER APPROVAL</span><b>+</b><span>BUSINESS CONTROL</span></div></section>
<section className="gemlog-trust"><div className="gemlog-section-kicker">DESIGNED FOR PROFESSIONALS</div><div className="gemlog-trust-grid"><div><strong>01</strong><h3>Your business. Your data.</h3><p>Business workspaces are designed around controlled access and tenant separation.</p></div><div><strong>02</strong><h3>Trace every important step.</h3><p>Keep operational records and certificate activity accountable and auditable.</p></div><div><strong>03</strong><h3>One ecosystem. Your pace.</h3><p>Use the products your business needs, with room to expand as you grow.</p></div></div></section>
<footer className="gemlog-footer"><a className="gemlog-brand" href="/"><span className="gemlog-brand-mark">G</span><span>GEM<span className="gemlog-brand-light">LOG</span></span></a><span>THE GLOBAL GEMSTONE BUSINESS ECOSYSTEM</span><a href="/verify">Certificate verification ↗</a><small>© {new Date().getFullYear()} GemLog. A Baza Group platform.</small></footer>
</main>;
}