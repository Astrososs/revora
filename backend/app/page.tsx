export default function Page() {
  return <main style={{fontFamily: "system-ui", maxWidth: 640, margin: "48px auto", padding: "0 16px", lineHeight: 1.5}}>
    <h1>Bilval backend (lokal)</h1>
    <p>Det här är API:t. Använd Lovable-gränssnittet för att söka bilar.</p>
    <p>Endpoints: <code>POST /api/ai-search</code>, <code>GET /api/listings</code>, <code>GET /api/photos/…</code>, <code>/api/health</code>, <code>/api/ready</code>.</p>
  </main>;
}
