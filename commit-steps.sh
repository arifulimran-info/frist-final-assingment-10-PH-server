#!/usr/bin/env bash
# Creates a clean history of meaningful commits, one feature at a time.
# Usage: git remote add origin <url>   (optional)  then:  bash commit-steps.sh
set -e
[ -d .git ] || git init -b main
c() { # c "message" path...
  msg="$1"; shift
  for p in "$@"; do [ -e "$p" ] && git add -- ":(literal)$p"; done
  if ! git diff --cached --quiet; then git commit -q -m "$msg" && echo "✔ $msg"; fi
}
c "chore: initialize Express project with dependencies and env template" package.json .gitignore .env.example
c "chore: add Vercel configuration and serverless entry" vercel.json api/index.js
c "feat: add MongoDB connection with cached client and indexes" src/config/db.js
c "feat: add shared helpers for ids, pagination and notifications" src/utils/helpers.js
c "feat: add server-side validation for bookings, packages, categories and business profile" src/utils/validate.js
c "feat: verify BetterAuth JWT via JWKS and add role-based middleware" src/middleware/auth.js
c "feat: set up Express app with CORS, raw webhook body and error handling" src/app.js index.js
c "feat: add public category, package search/filter/sort/pagination and testimonial endpoints" src/routes/public.js
c "feat: add notification endpoints" src/routes/common.js
c "feat: add booking creation with server-side total calculation, cancellation and reviews" src/routes/bookings.js
c "feat: add Stripe payment service with verified payment finalization" src/services/payment.js
c "feat: add checkout, verification and webhook payment routes" src/routes/payments.js
c "feat: add manager package CRUD, booking responses and event progress workflow" src/routes/manager.js src/services/packages.js
c "feat: add admin management routes and aggregation-based platform statistics" src/routes/admin.js
c "feat: add Gemini-powered CaterPro assistant grounded in package data" src/routes/chat.js
c "feat: add seed script for categories, admin and sample packages" scripts/seed.js
c "docs: add README with setup, API overview and deployment guide" README.md
echo "Done. Push with: git push -u origin main"
