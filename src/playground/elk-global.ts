// Stand-in for the bundled layout engine when the page loads it from a CDN.
export default (globalThis as { ELK?: unknown }).ELK;
