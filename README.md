# Revora

Revora is a Swedish car-finder MVP. Browse and filter fictional listings, compare cars side by side, or try a guided search that narrows the list based on what you need.

This portfolio edition contains the React/TypeScript frontend and Next.js API. The guided search runs locally in rules-based mode; no API key or database is needed. The 24 listings are fictional. Real dealer inventory, photos, workshop data, deployment configuration and private pilot materials are not included. The original interface was prototyped with Lovable.

## Run locally

Use Node.js 22.12 or newer and open two terminals:

    cd backend
    npm ci
    npm run dev

    cd frontend
    npm ci
    npm run dev

Open http://127.0.0.1:5173. For the guided search, try **Jag söker en bil under 250 000 kr**. The map uses city-centre markers for the synthetic listings, not dealer addresses.
