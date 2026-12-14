# FIKIR Bakery & Pastry ERP

Complete multi-branch Bakery & Pastry Enterprise Resource Planning (ERP) application with:

- **Live Full-Stack Web App** (React + TypeScript + Tailwind CSS + Chart.js + JsBarcode + Express + SQLite)
- **DirectAdmin Shared Hosting Deployment Package** (`directadmin_package/` containing PHP 8.2+ MVC source code, MySQL/MariaDB `database/install.sql`, `.htaccess`, `config.example.php`, web installer `install.php`, and user/technical manuals)

## Running Locally

```bash
npm install
npm run dev
```

Open `http://localhost:3000`.

## Deploying to DirectAdmin (PHP 8.2+ & MySQL)

1. Zip or upload the contents of `directadmin_package/` (or download the ready-to-upload ZIP directly from **Backup & Restore** / **IT Administration** inside the app).
2. Follow `directadmin_package/docs/DIRECTADMIN_INSTALLATION_GUIDE.md`.
