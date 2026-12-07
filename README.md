# StockFlow
Inventory and sales management portfolio app using React, Node.js, Express and MySQL.

## Features
- JWT login and registration with bcrypt password hashing
- Owner / manager / staff roles
- Product catalogue, SKU, pricing and stock levels
- Low-stock alerts and manual stock adjustments
- Customer directory
- Sales with multiple items and automatic stock deduction
- Cancel sales and restore stock
- Dashboard metrics and recent activity

## Setup
1. Create a MySQL database named `stockflow`.
2. Run `backend/database/schema.sql` in MySQL Workbench.
3. In `backend`, copy `.env.example` to `.env`, fill in your MySQL password and a long JWT secret, then run `npm install` and `npm run dev`.
4. In another terminal, enter `frontend`, copy `.env.example` to `.env`, run `npm install` and `npm run dev`.
5. Open `http://localhost:5174`.

First registered user becomes owner. Later registrations become staff. Owner can promote staff to manager on the Team page.

## GitHub
From the project root:
```bash
git init
git add .
git commit -m "Build StockFlow inventory management app"
git branch -M main
git remote add origin https://github.com/YOUR-USERNAME/stockflow.git
git push -u origin main
```
Do not commit `.env` files.

This is a learning MVP, not production ERP/accounting software. Add tests, rate limiting, audit trails, backups, HTTPS and production secret management before deployment.
