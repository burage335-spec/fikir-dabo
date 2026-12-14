# FIKIR Bakery & Pastry ERP — Backup & Restoration Guide

## 1. Creating Backups
1. **In-App Backup**: Log in as Owner or IT Administrator, navigate to **Backup & Restore**, enter an optional note, and click **Create Database Snapshot**.
2. **Download**: Click **Download** on any snapshot to save an off-site copy locally or to cloud storage.
3. **DirectAdmin MySQL Export**: In DirectAdmin -> **MySQL Management**, click **Download** next to your ERP database for a compressed `.sql.gz` dump.

## 2. Restoring a Snapshot
1. **In-App Verification & Restore**: Select the verified snapshot in **Backup & Restore** and trigger restoration.
2. **DirectAdmin phpMyAdmin Restore**: Open **phpMyAdmin** from DirectAdmin, select your ERP database, choose **Import**, select your `.sql` backup file, and click **Go**.

## 3. Recommended Retention Policy
- Daily automated backups retained for 30 days.
- Pre-payroll and month-end closing snapshots archived off-site before closing financial periods.
