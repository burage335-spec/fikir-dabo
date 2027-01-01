export type ManualControlKind = 'Button' | 'Icon' | 'Toggle' | 'Filter' | 'Tab' | 'Link';

export interface ModuleControlEntry {
  control: string;
  kind: ManualControlKind;
  actionEn: string;
  actionAm: string;
}

export const GLOBAL_UI_CONTROLS: ModuleControlEntry[] = [
  {
    control: 'Sidebar Collapse Chevron (< / >)',
    kind: 'Icon',
    actionEn: 'Expands or collapses the left navigation rail to give tables and POS grids more horizontal space.',
    actionAm: 'ለሰንጠረዦች እና ለPOS ተጨማሪ ቦታ ለመስጠት የግራ ምናሌውን ያጠባል ወይም ያሰፋል።',
  },
  {
    control: 'Jump to module... (Search Icon)',
    kind: 'Filter',
    actionEn: 'Quickly searches and jumps straight to any of the 39 ERP modules without scrolling the sidebar.',
    actionAm: 'የግራ ምናሌውን ሳይፈልጉ በቀጥታ ወደ ማንኛውም ከ39ኙ ሞጁሎች ለመግባት ያገለግላል።',
  },
  {
    control: 'Language Toggle (EN / አማርኛ)',
    kind: 'Toggle',
    actionEn: 'Switches all navigation labels, headings, buttons, and table text between English and Amharic.',
    actionAm: 'ሁሉንም ምናሌዎች፣ ርዕሶች፣ ቁልፎች እና ሰንጠረዦች በእንግሊዝኛ እና በአማርኛ መካከል ይቀይራል።',
  },
  {
    control: 'Manual (PDF) Icon Button',
    kind: 'Button',
    actionEn: 'Downloads this latest illustrated bilingual operating manual PDF directly from the server.',
    actionAm: 'ይህንን የተሟላ ባለ ምስል የሁለት ቋንቋ (EN/AM) የአጠቃቀም መመሪያ በPDF ያወርዳል።',
  },
  {
    control: 'Install App Icon Button',
    kind: 'Button',
    actionEn: 'Installs FIKIR ERP as a desktop or mobile Progressive Web App (PWA) for one-tap launch.',
    actionAm: 'FIKIR ERPን በኮምፒውተር ወይም በስልክ ላይ እንደ መተግበሪያ (PWA) ይጭናል።',
  },
  {
    control: 'Theme Toggle (Sun / Moon Icon)',
    kind: 'Icon',
    actionEn: 'Switches the interface between bright Cream Light Mode and low-glare Espresso Dark Mode.',
    actionAm: 'የስክሪኑን ገጽታ በብርሃን (Light Mode) እና በጨለማ (Dark Mode) መካከል ይቀይራል።',
  },
  {
    control: 'Open POS Button',
    kind: 'Button',
    actionEn: 'Jumps immediately into the Point of Sale counter checkout workspace from any module.',
    actionAm: 'ከማንኛውም ሞጁል በቀጥታ ወደ POS የሽያጭ መመዝገቢያ ይወስዳል።',
  },
  {
    control: '+ New Bake Button',
    kind: 'Button',
    actionEn: 'Opens the Bakery Production screen directly so bakers can schedule or record a new batch.',
    actionAm: 'አዲስ የዳቦ ምርት ለማቀድ ወይም ለመመዝገብ በቀጥታ ወደ ምርት ክፍል ይወስዳል።',
  },
  {
    control: 'Notification Bell Icon (Badge)',
    kind: 'Icon',
    actionEn: 'Shows unread alerts count and opens Notifications for low stock, approvals, and password changes.',
    actionAm: 'ያልተነበቡ ማሳወቂያዎችን ብዛት ያሳያል፤ ወደ ማንቂያዎች (ዝቅተኛ ክምችት፣ የይለፍ ቃል ለውጥ) ይወስዳል።',
  },
  {
    control: 'Change Password / Change Password Now',
    kind: 'Button',
    actionEn: 'Opens the password update modal requiring your current password; notifies Owner, GM, and Developer.',
    actionAm: 'የአሁኑን የይለፍ ቃል በመጠየቅ አዲስ የይለፍ ቃል መቀየሪያ ይከፍታል፤ ለባለቤት/GM/ገንቢ ማሳወቂያ ይልካል።',
  },
  {
    control: 'Dismiss (X) Icon on Reminder Banner',
    kind: 'Icon',
    actionEn: 'Temporarily hides the amber temporary-password reminder bar for the current view.',
    actionAm: 'ቢጫውን የይለፍ ቃል መቀየሪያ ማስታወሻ አሞሌ ለጊዜው ይደብቃል።',
  },
  {
    control: 'User Profile & Sign Out Icon',
    kind: 'Button',
    actionEn: 'Displays your signed-in name and role; Sign Out safely ends your authenticated session.',
    actionAm: 'የገቡበትን ስም እና ድርሻ ያሳያል፤ Sign Out ክፍለ-ጊዜዎን በደህንነት ይዘጋል።',
  },
];

export const MODULE_CONTROLS: Record<string, ModuleControlEntry[]> = {
  dashboard: [
    {
      control: 'Branch Filter Dropdown',
      kind: 'Filter',
      actionEn: 'Switches KPIs, charts, and alerts between All Branches (Consolidated) or one branch.',
      actionAm: 'የKPI እና የግራፍ መረጃዎችን ለሁሉም ቅርንጫፎች ወይም ለአንድ ቅርንጫፍ ብቻ ያሳያል።',
    },
    {
      control: 'Print Executive Summary',
      kind: 'Button',
      actionEn: 'Opens a printable PDF summary of revenue, expenses, rents, profits, and alerts.',
      actionAm: 'የገቢ፣ ወጪ፣ ኪራይ፣ ትርፍ እና ማንቂያዎችን ማጠቃለያ ለህትመት (PDF) ያዘጋጃል።',
    },
    {
      control: 'Daily Quick-Action Bar (6 Buttons)',
      kind: 'Button',
      actionEn: 'One-click shortcuts to Open POS Terminal, Daily Production, Credit & Deliveries, Store & Inventory, Expenses & Rent, and HR & Payroll.',
      actionAm: 'ወደ POS፣ ዕለታዊ ምርት፣ ዱቤ/ማድረሻ፣ መጋዘን፣ ወጪ/ኪራይ እና HR/ደመወዝ በአንድ ንክኪ ይወስዳል።',
    },
    {
      control: 'Revenue & Expense Cards / KPI Links',
      kind: 'Button',
      actionEn: 'Clicking Today/Weekly/Monthly Revenue or Kitchen Expense cards drills into the matching ledger.',
      actionAm: 'የገቢ ወይም የኩሽና ወጪ ካርዶችን መንካት ዝርዝር ሪፖርቱን ይከፍታል።',
    },
    {
      control: 'All Sales -> / Manage Expenses -> / Log Kitchen Usage ->',
      kind: 'Link',
      actionEn: 'Direct jump links to Sales Management, Expenses, or Production Daily Kitchen Consumption.',
      actionAm: 'በቀጥታ ወደ ሽያጭ፣ ወጪዎች ወይም ዕለታዊ የኩሽና ፍጆታ መመዝገቢያ ይወስዳሉ።',
    },
    {
      control: 'Edit Branch Rents & Bills',
      kind: 'Button',
      actionEn: 'Opens branch house/shop rent and fixed monthly utility schedules (Water, Electricity, etc.).',
      actionAm: 'የቅርንጫፎችን የቤት/ሱቅ ኪራይ እና ወርሃዊ ቋሚ ወጪዎች (ውሃ፣ መብራት) ማስተካከያ ይከፍታል።',
    },
  ],

  pos: [
    {
      control: 'Branch & Cashier Dropdowns',
      kind: 'Filter',
      actionEn: 'Selects the active POS station/branch and the cashier operating the cash drawer.',
      actionAm: 'የPOS ቅርንጫፍ እና ገንዘብ ተቀባዩን ይመርጣል።',
    },
    {
      control: 'Open Cashier Shift / Close Shift',
      kind: 'Button',
      actionEn: 'Starts a cashier shift with opening float cash or closes and reconciles expected drawer cash.',
      actionAm: 'መነሻ ጥሬ ገንዘብ በማስገባት ፈረቃ ይከፍታል ወይም በመጨረሻ ገንዘቡን አስተካክሎ ይዘጋል።',
    },
    {
      control: 'Daily Sales / X & Z Reports',
      kind: 'Button',
      actionEn: 'Opens mid-shift X-Report snapshots, end-of-day Z-Report closing, and printed cash summaries.',
      actionAm: 'የፈረቃ መካከል X-Report፣ የቀን መዝጊያ Z-Report እና የዕለት ሽያጭ ማጠቃለያ ይከፍታል።',
    },
    {
      control: 'Delivery & Receiving',
      kind: 'Button',
      actionEn: 'Opens the station dispatch modal to log or confirm deliveries and receipts for all POS stations.',
      actionAm: 'ለሁሉም POS ጣቢያዎች የማድረሻ እና የመቀበያ (Dispatch/Receive) መስኮት ይከፍታል።',
    },
    {
      control: 'Barcode Input + Add Button',
      kind: 'Button',
      actionEn: 'Manually enters or receives USB barcode scanner input and adds the matched SKU to the cart.',
      actionAm: 'ባርኮድ በመጻፍ ወይም በስካነር በማንበብ ምርቱን ወደ ጋሪው (Cart) ይጨምራል።',
    },
    {
      control: '1D Barcode Scanner (Camera Icon)',
      kind: 'Button',
      actionEn: 'Opens the live device camera barcode scanner for Code-128 and EAN-13 product labels.',
      actionAm: 'በካሜራ Code-128 እና EAN-13 ባርኮዶችን ለማንበብ ስካነር ይከፍታል።',
    },
    {
      control: 'Category Tabs (All Items, Bread, Cakes...)',
      kind: 'Tab',
      actionEn: 'Filters product tiles quickly by bakery category during fast counter checkout.',
      actionAm: 'የምርት ካርዶችን በምድብ (ዳቦ፣ ኬክ፣ ፓስትሪ፣ ኩኪስ...) በፍጥነት ያጣራል።',
    },
    {
      control: 'Product Tile Buttons',
      kind: 'Button',
      actionEn: 'Adds one unit of that product (showing live retail stock and ETB price) into the active cart.',
      actionAm: 'የተመረጠውን ምርት (ከቀሪ ክምችት እና ዋጋ ጋር) ወደ ጋሪው ይጨምራል።',
    },
    {
      control: 'Payment Method & Complete Sale',
      kind: 'Button',
      actionEn: 'Selects Cash, Card, Telebirr, Bank, Split, or Credit, records VAT, deducts stock, and prints QR receipt.',
      actionAm: 'የክፍያ ዘዴ መርጦ ሽያጩን ያጠናቅቃል፣ 15% VAT እና ክምችት ይቀንሳል፣ ደረሰኝ ያትማል።',
    },
  ],

  sales: [
    {
      control: 'Search Input',
      kind: 'Filter',
      actionEn: 'Filters completed sales receipts by receipt number, cashier name, customer, or payment method.',
      actionAm: 'ደረሰኞችን በቁጥር፣ በገንዘብ ተቀባይ፣ በደንበኛ ወይም በክፍያ ዘዴ ይፈልጋል።',
    },
    {
      control: 'Export CSV Icon Button',
      kind: 'Button',
      actionEn: 'Downloads the filtered sales register as a spreadsheet-ready CSV file.',
      actionAm: 'የተጣራውን የሽያጭ ዝርዝር በCSV ፋይል ያወርዳል።',
    },
    {
      control: 'Print Sales Report Icon Button',
      kind: 'Button',
      actionEn: 'Generates a formatted, printable PDF sales summary with branch totals and VAT breakdown.',
      actionAm: 'ከቅርንጫፍ ድምር እና 15% VAT ዝርዝር ጋር የሽያጭ ሪፖርት PDF ያትማል።',
    },
    {
      control: 'View Receipt / Return Row Controls',
      kind: 'Button',
      actionEn: 'Inspects sold line items on a receipt or processes an authorized refund/return reversal.',
      actionAm: 'የደረሰኝ ዝርዝር ያሳያል ወይም የተፈቀደ መመለሻ (Return) ያስተናግዳል።',
    },
  ],

  credit_orders: [
    {
      control: 'Copy Portal URL Icon Button',
      kind: 'Button',
      actionEn: 'Copies the B2B Client Portal link so credit clients can sign in and place orders online.',
      actionAm: 'የB2B ደንበኞች ፖርታል አድራሻን (URL) ወደ ክሊፕቦርድ ይቀዳል።',
    },
    {
      control: 'Open Client Portal Link',
      kind: 'Link',
      actionEn: 'Opens the customer-facing credit ordering portal in a separate view to verify client UX.',
      actionAm: 'የደንበኞች የዱቤ ትዕዛዝ ፖርታልን ይከፍታል።',
    },
    {
      control: 'New Credit Order Button',
      kind: 'Button',
      actionEn: 'Creates a B2B credit order for a registered client with line items, delivery date, and notes.',
      actionAm: 'ለተመዘገበ የድርጅት ደንበኛ አዲስ የዱቤ ትዕዛዝ ይፈጥራል።',
    },
    {
      control: 'Module Sub-Tabs (4 Tabs)',
      kind: 'Tab',
      actionEn: 'Switches between Orders & Payments, Production Demand, Delivery & Receiving, and Client Profiles & Portal Access.',
      actionAm: 'በትዕዛዞች/ክፍያዎች፣ የምርት ፍላጎት፣ ማድረሻ/መቀበያ እና የደንበኛ መገለጫ/ፖርታል መካከል ይቀይራል።',
    },
    {
      control: 'Delivery & Payment Status Filters + Filter Button',
      kind: 'Filter',
      actionEn: 'Narrows orders by Pending, Confirmed, Ready, Dispatched, Delivered, or Unpaid/Partial/Paid.',
      actionAm: 'ትዕዛዞችን በማድረሻ ሁኔታ እና በክፍያ ሁኔታ (ያልተከፈለ/በከፊል/የተከፈለ) ያጣራል።',
    },
    {
      control: 'Export CSV Icon Button',
      kind: 'Button',
      actionEn: 'Exports filtered credit orders, client balances, and payment statuses to CSV.',
      actionAm: 'የዱቤ ትዕዛዞችን እና የክፍያ ሁኔታዎችን ወደ CSV ያወርዳል።',
    },
    {
      control: 'Order Code / Details Button',
      kind: 'Button',
      actionEn: 'Expands the order row to inspect line items, audit history, delivery station, and payment log.',
      actionAm: 'የትዕዛዙን ምርቶች፣ የክፍያ ታሪክ እና የማድረሻ ዝርዝር ይዘረጋል።',
    },
    {
      control: 'Delivery Status Dropdown (Per Row)',
      kind: 'Filter',
      actionEn: 'Advances an order through Pending -> Confirmed -> Ready -> Dispatched -> Delivered with audit trail.',
      actionAm: 'የትዕዛዝ ሁኔታን ከPending እስከ Delivered በኦዲት ምዝገባ ያሸጋግራል።',
    },
    {
      control: 'Submit Payment Button',
      kind: 'Button',
      actionEn: 'Records a cash, bank, or Telebirr settlement against a credit order and updates receivable balance.',
      actionAm: 'በጥሬ ገንዘብ፣ ባንክ ወይም ቴሌብር የተፈጸመ ክፍያ መዝግቦ ቀሪ ዕዳን ይቀንሳል።',
    },
    {
      control: 'Delivery & Receiving Card Actions',
      kind: 'Button',
      actionEn: 'Marks station/client dispatches as Dispatched, Delivered, Received, or Flagged and opens Audit Trail.',
      actionAm: 'የPOS ጣቢያ እና የደንበኛ ማድረሻዎችን ተልኳል/ደርሷል/ተቀብለዋል ብሎ ይመዘግባል።',
    },
  ],

  customers: [
    {
      control: 'Print Receivables Report Icon Button',
      kind: 'Button',
      actionEn: 'Prints an Accounts Receivable PDF summarizing every customer credit limit and unpaid balance.',
      actionAm: 'የሁሉም ደንበኞችን የዱቤ ገደብ እና ያልተከፈለ ዕዳ በPDF ያትማል።',
    },
    {
      control: 'Client Portal Link',
      kind: 'Link',
      actionEn: 'Opens the B2B Client Ordering Portal linked to corporate customer accounts.',
      actionAm: 'ከድርጅት ደንበኞች ጋር የተገናኘውን የB2B ፖርታል ይከፍታል።',
    },
    {
      control: 'Add Customer Button',
      kind: 'Button',
      actionEn: 'Opens the form to register a new Retail, VIP, or Corporate credit customer account.',
      actionAm: 'አዲስ የችርቻሮ፣ VIP ወይም የድርጅት ደንበኛ መመዝገቢያ ይከፍታል።',
    },
    {
      control: 'Profile Icon Button (Per Row)',
      kind: 'Button',
      actionEn: 'Opens the customer profile to edit contact details, credit limit, portal login, or settle payments.',
      actionAm: 'የደንበኛውን ስልክ፣ የዱቤ ገደብ፣ የፖርታል መግቢያ እና ክፍያ ለማስተካከል ይከፍታል።',
    },
  ],

  products: [
    {
      control: 'Store Workflow Sub-Tabs (6 Tabs)',
      kind: 'Tab',
      actionEn: 'Switches between Materials & Store Items, Store Request, Purchase Request, Issuing (SIV), Receiving (GRN), and Daily Store Report.',
      actionAm: 'በጥሬ እቃ ዝርዝር፣ የመጋዘን ጥያቄ፣ ግዢ ጥያቄ፣ SIV፣ GRN እና ዕለታዊ ሪፖርት መካከል ይቀይራል።',
    },
    {
      control: 'Material Type Filter Dropdown',
      kind: 'Filter',
      actionEn: 'Filters items by All Materials, Raw Material, Packaging, or Consumables.',
      actionAm: 'እቃዎችን በጥሬ እቃ፣ ማሸጊያ ወይም አላቂ እቃ ያጣራል።',
    },
    {
      control: 'Add Product Button',
      kind: 'Button',
      actionEn: 'Creates a new raw material, packaging, consumable, or catalog item with SKU and unit cost.',
      actionAm: 'አዲስ እቃ ከኮድ፣ መለኪያ እና የግዢ ዋጋ ጋር ይፈጥራል።',
    },
    {
      control: 'Deduct Quantity (-) & Add Quantity (+) Icons',
      kind: 'Icon',
      actionEn: 'Quickly adjusts store quantity down or up with an immediate ledger update on the selected item.',
      actionAm: 'የተመረጠውን እቃ ብዛት በፍጥነት ይቀንሳል (-) ወይም ይጨምራል (+)።',
    },
    {
      control: 'Edit Icon Button (Pencil)',
      kind: 'Icon',
      actionEn: 'Opens the edit form to change product name, category, unit cost, VAT, or reorder level.',
      actionAm: 'የእቃውን ስም፣ ምድብ፣ ዋጋ ወይም ዝቅተኛ ክምችት ገደብ ለማስተካከል ይከፍታል።',
    },
    {
      control: 'Remove Item Icon Button (Trash)',
      kind: 'Icon',
      actionEn: 'Removes an obsolete item from the active materials catalog list (subject to confirmation).',
      actionAm: 'የማያገለግል እቃን ከዝርዝር ላይ ያስወግዳል።',
    },
  ],

  categories: [
    {
      control: 'Add Category Button',
      kind: 'Button',
      actionEn: 'Creates a new product or raw-material category mapped to POS tabs or warehouse stock.',
      actionAm: 'ለPOS ወይም ለመጋዘን የሚያገለግል አዲስ የምርት ምድብ ይፈጥራል።',
    },
    {
      control: 'Remove Category Icon Button (Trash)',
      kind: 'Icon',
      actionEn: 'Deletes an unused category from the catalog configuration.',
      actionAm: 'ጥቅም ላይ ያልዋለ ምድብን ከስርዓቱ ያስወግዳል።',
    },
  ],

  product_images: [
    {
      control: 'Image Upload / Save Control',
      kind: 'Button',
      actionEn: 'Uploads or links a product photo so cashiers recognize breads, cakes, and pastries visually at POS.',
      actionAm: 'ምርቶችን በPOS ላይ በምስል ለመለየት ፎቶ ይሰቅላል ወይም URL ያስቀምጣል።',
    },
    {
      control: 'Delete Icon Button (Trash)',
      kind: 'Icon',
      actionEn: 'Deletes the assigned photo thumbnail from the product card.',
      actionAm: 'ከምርቱ ጋር የተያያዘውን ምስል ይሰርዛል።',
    },
  ],

  barcodes: [
    {
      control: 'Print All Labels Icon Button',
      kind: 'Button',
      actionEn: 'Opens a print-ready sheet containing every active product barcode label for shelf or bag stickers.',
      actionAm: 'ሁሉንም የባርኮድ መለያዎች በአንድ ጊዜ ለማተም ያዘጋጃል።',
    },
    {
      control: 'Product Selector Dropdown',
      kind: 'Filter',
      actionEn: 'Chooses the target SKU for generating or previewing a new barcode sticker.',
      actionAm: 'ባርኮድ የሚመነጭለትን ምርት ይመርጣል።',
    },
    {
      control: 'Barcode Format Dropdown (Code 128 / EAN-13)',
      kind: 'Filter',
      actionEn: 'Selects the barcode symbology standard compatible with USB and camera scanners.',
      actionAm: 'የባርኮድ አይነትን (Code 128 ወይም EAN-13) ይመርጣል።',
    },
    {
      control: 'Generate Label Icon Button',
      kind: 'Button',
      actionEn: 'Creates a fresh scannable SVG barcode entry ready for printing and POS lookup.',
      actionAm: 'አዲስ የሚነበብ የባርኮድ መለያ ያመነጫል።',
    },
  ],

  inventory: [
    {
      control: 'Inventory Sub-Tabs (6 Tabs)',
      kind: 'Tab',
      actionEn: 'Switches between PO, GRN, SIV, Inventory Stock, Stock Batches & Ledger, and Daily/Weekly/Monthly Counts.',
      actionAm: 'በPO፣ GRN፣ SIV፣ ክምችት፣ ባች/መዝገብ እና የቆጠራ ሉሆች መካከል ይቀይራል።',
    },
    {
      control: 'Print Count Sheet (PDF) Icon Button',
      kind: 'Button',
      actionEn: 'Generates printable physical count sheets for Raw Materials, Packaging, Consumables, and Other Materials.',
      actionAm: 'ለጥሬ እቃ፣ ማሸጊያ፣ አላቂ እና ሌሎች እቃዎች የሚታተም የቆጠራ ወረቀት (PDF) ያዘጋጃል።',
    },
    {
      control: 'Material / Item / Warehouse Filters',
      kind: 'Filter',
      actionEn: 'Filters live balances by material group, specific A-Z item, or branch warehouse.',
      actionAm: 'የክምችት ዝርዝሩን በእቃ አይነት፣ በስም ወይም በመጋዘን ያጣራል።',
    },
    {
      control: 'Print Stock Report Icon Button',
      kind: 'Button',
      actionEn: 'Exports a formatted PDF snapshot of current stock on hand, unit cost, and total ETB valuation.',
      actionAm: 'የአሁኑን ክምችት፣ ነጠላ ዋጋ እና ጠቅላላ ግምት በPDF ያትማል።',
    },
  ],

  warehouses: [
    {
      control: 'Add Warehouse Icon Button',
      kind: 'Button',
      actionEn: 'Creates a new storage room (Retail & Finished, Raw Materials, or Flour Mill) linked to a branch.',
      actionAm: 'ከቅርንጫፍ ጋር የተገናኘ አዲስ መጋዘን (የሽያጭ፣ ጥሬ እቃ ወይም ወፍጮ) ይፈጥራል።',
    },
  ],

  purchasing: [
    {
      control: 'Sub-Tabs (PO / GRN / SIV / Stock)',
      kind: 'Tab',
      actionEn: 'Quickly moves across Purchase Orders, Receiving Orders, Issuing Orders, and live Inventory Stock.',
      actionAm: 'በግዢ፣ መቀበያ፣ መውጫ እና ክምችት መካከል በፍጥነት ይቀይራል።',
    },
    {
      control: 'Supplier / Branch / Warehouse Dropdowns',
      kind: 'Filter',
      actionEn: 'Assigns the vendor, requesting branch, and destination warehouse for the Purchase Order.',
      actionAm: 'አቅራቢውን፣ ቅርንጫፉን እና መድረሻ መጋዘኑን ይመርጣል።',
    },
    {
      control: '+ Add Line Item Button',
      kind: 'Button',
      actionEn: 'Appends another raw material, packaging, or consumable row with quantity and unit cost.',
      actionAm: 'ተጨማሪ የግዢ እቃ መስመር ወደ ትዕዛዙ ይጨምራል።',
    },
    {
      control: 'Create Purchase Order Icon Button',
      kind: 'Button',
      actionEn: 'Saves the PO for approval, printable PDF generation, and later goods receiving via GRN.',
      actionAm: 'የግዢ ትዕዛዙን ለማጽደቅ እና ለGRN መቀበያ ያስቀምጣል።',
    },
  ],

  stock_receiving: [
    {
      control: 'Sub-Tabs (PO / GRN / SIV / Stock)',
      kind: 'Tab',
      actionEn: 'Navigates smoothly between purchasing, receiving, issuing, and inventory balances.',
      actionAm: 'በPO፣ GRN፣ SIV እና ክምችት መካከል በቀላሉ ይቀይራል።',
    },
    {
      control: 'New Direct Receiving Order Icon Button',
      kind: 'Button',
      actionEn: 'Opens direct GRN intake to record physical goods arriving without a pre-existing Purchase Order.',
      actionAm: 'ያለ ቀድሞ PO የገቡ እቃዎችን በቀጥታ በGRN ለመመዝገብ ይከፍታል።',
    },
  ],

  stock_issuing: [
    {
      control: 'Sub-Tabs (PO / GRN / SIV / Stock)',
      kind: 'Tab',
      actionEn: 'Switches across purchasing, GRN receiving, SIV issuing, and live stock views.',
      actionAm: 'በግዢ፣ መቀበያ፣ መውጫ እና ክምችት መካከል ይቀይራል።',
    },
    {
      control: 'Branch / Warehouse / Department Dropdowns',
      kind: 'Filter',
      actionEn: 'Selects source warehouse and the kitchen or production department receiving the materials.',
      actionAm: 'መነሻ መጋዘን እና እቃውን የሚቀበለውን የምርት ክፍል ይመርጣል።',
    },
    {
      control: '+ Add Item Button',
      kind: 'Button',
      actionEn: 'Adds a material row showing available warehouse quantity before issuing.',
      actionAm: 'ቀሪውን ክምችት እያሳየ ተጨማሪ የሚወጣ እቃ ይጨምራል።',
    },
    {
      control: 'Create Issuing Order Icon Button',
      kind: 'Button',
      actionEn: 'Creates an SIV voucher, deducts FIFO batches upon approval, and prepares a signed PDF slip.',
      actionAm: 'የእቃ መውጫ (SIV) ፈጥሮ ሲጸድቅ በFIFO ክምችት ይቀንሳል፣ PDF ያዘጋጃል።',
    },
  ],

  stock_transfers: [
    {
      control: 'Source & Destination Warehouse Dropdowns',
      kind: 'Filter',
      actionEn: 'Selects the sending warehouse and the receiving branch or Flour Mill warehouse.',
      actionAm: 'ላኪውን እና ተቀባዩን መጋዘን ይመርጣል።',
    },
    {
      control: 'Product Dropdown',
      kind: 'Filter',
      actionEn: 'Picks the raw material, packaging, or finished item being transferred.',
      actionAm: 'የሚዛወረውን እቃ ይመርጣል።',
    },
    {
      control: 'Dispatch Icon Button',
      kind: 'Button',
      actionEn: 'Executes the inter-branch stock transfer and records the movement audit entry.',
      actionAm: 'ዝውውሩን አከናውኖ በኦዲት መዝገብ ላይ ያስቀምጣል።',
    },
  ],

  stock_adjustments: [
    {
      control: 'Warehouse & Product Dropdowns',
      kind: 'Filter',
      actionEn: 'Selects the exact storage location and SKU whose balance is being reconciled.',
      actionAm: 'ማስተካከያ የሚደረግበትን መጋዘን እና እቃ ይመርጣል።',
    },
    {
      control: 'Adjustment Reason Dropdown',
      kind: 'Filter',
      actionEn: 'Categorizes the variance (Spoilage / Stale, Damaged Packaging, Stock Count Variance, etc.).',
      actionAm: 'የልዩነቱን ምክንያት (ብልሽት፣ ጉዳት፣ የቆጠራ ልዩነት) ይመርጣል።',
    },
    {
      control: 'Submit Adjustment Button',
      kind: 'Button',
      actionEn: 'Applies the positive or negative quantity correction and logs shrinkage/audit impact.',
      actionAm: 'የመጠን ማስተካከያውን አድርጎ በኦዲት እና በሂሳብ መዝገብ ያስቀምጣል።',
    },
  ],

  suppliers: [
    {
      control: 'Print Preview Icon Button',
      kind: 'Button',
      actionEn: 'Generates a printable PDF supplier directory with TIN numbers, terms, and payable balances.',
      actionAm: 'የአቅራቢዎችን TIN፣ የክፍያ ውል እና ቀሪ ዕዳ በPDF ያትማል።',
    },
    {
      control: 'Add Supplier Icon Button',
      kind: 'Button',
      actionEn: 'Opens the form to onboard a new flour mill, dairy, oil, or packaging vendor.',
      actionAm: 'አዲስ አቅራቢ ለመመዝገብ ቅጽ ይከፍታል።',
    },
  ],

  production: [
    {
      control: 'Record Finished Good Icon Button',
      kind: 'Button',
      actionEn: 'Logs completed bakery output with recipe unit cost, total production quantity, and cost total.',
      actionAm: 'የተመረተውን ዳቦ/ኬክ ብዛት፣ የነጠላ ዋጋ እና ጠቅላላ ወጪ ይመዘግባል።',
    },
    {
      control: 'Add Daily Kitchen Expenses Icon Button',
      kind: 'Button',
      actionEn: 'Opens the quick modal to record daily kitchen material usage and production costs.',
      actionAm: 'ዕለታዊ የኩሽና ጥሬ እቃ ፍጆታ እና ወጪ መመዝገቢያ ይከፍታል።',
    },
    {
      control: 'Print Report / Print Preview Icon Buttons',
      kind: 'Button',
      actionEn: 'Generates printable PDF summaries matching finished goods output against kitchen consumption.',
      actionAm: 'የምርት ውጤትን ከኩሽና ፍጆታ ጋር የሚያነጻጽር PDF ሪፖርት ያትማል።',
    },
    {
      control: 'All Dates & Warehouse Filters',
      kind: 'Filter',
      actionEn: 'Filters batch orders and consumption logs by date range or production warehouse.',
      actionAm: 'የምርት እና የፍጆታ መዝገቦችን በቀን እና በመጋዘን ያጣራል።',
    },
    {
      control: 'Schedule Bake Icon Button',
      kind: 'Button',
      actionEn: 'Creates a planned bakery batch linked to a recipe, baker, and target shift.',
      actionAm: 'ከቀመር (Recipe) እና ከጋጋሪ ጋር የተያያዘ የዳቦ ምርት ያቅዳል።',
    },
    {
      control: 'Export CSV Icon Button',
      kind: 'Button',
      actionEn: 'Downloads daily production and consumption records as a CSV spreadsheet.',
      actionAm: 'የምርት እና የፍጆታ መረጃዎችን በCSV ያወርዳል።',
    },
    {
      control: 'Add Material / Remove Row Icons',
      kind: 'Icon',
      actionEn: 'Adds or removes raw-material rows inside the Daily Kitchen Consumption log form.',
      actionAm: 'በዕለታዊ የኩሽና ፍጆታ ቅጽ ውስጥ የጥሬ እቃ መስመር ይጨምራል ወይም ይሰርዛል።',
    },
    {
      control: 'Record Daily Consumption Button',
      kind: 'Button',
      actionEn: 'Saves kitchen raw-material usage for the selected date and updates dashboard/GL cost totals.',
      actionAm: 'የተመዘገበውን የኩሽና ጥሬ እቃ ፍጆታ አስቀምጦ ዳሽቦርድ እና GL ወጪ ያዘምናል።',
    },
  ],

  recipes: [
    {
      control: 'Print Preview Icon Button',
      kind: 'Button',
      actionEn: 'Produces a printable PDF of standardized recipes, ingredient ratios, and unit costs.',
      actionAm: 'የምግብ አዘገጃጀት ቀመሮችን እና የነጠላ ምርት ወጪዎችን በPDF ያትማል።',
    },
    {
      control: 'New Recipe Icon Button',
      kind: 'Button',
      actionEn: 'Creates a Bill of Materials (BOM) formula using every available raw material from production.',
      actionAm: 'ሁሉንም ጥሬ እቃዎች በመጠቀም አዲስ የምርት ቀመር (Recipe) ይፈጥራል።',
    },
  ],

  production_planning: [
    {
      control: 'Record Finished Good / Add Daily Kitchen Expenses',
      kind: 'Button',
      actionEn: 'Shortcuts to record finished bakery output or daily kitchen raw-material usage directly.',
      actionAm: 'የተጠናቀቀ ምርት ወይም ዕለታዊ የኩሽና ፍጆታ በቀጥታ ለመመዝገብ ያገለግላል።',
    },
    {
      control: 'Schedule Bake Icon Button',
      kind: 'Button',
      actionEn: 'Plans upcoming morning, afternoon, or event baking batches ahead of raw-material prep.',
      actionAm: 'የሚመጡ የጠዋት፣ የከሰዓት ወይም የልዩ ትዕዛዝ ምርቶችን ቀድሞ ያቅዳል።',
    },
    {
      control: 'All Dates & Warehouse Filters',
      kind: 'Filter',
      actionEn: 'Switches between date windows and assigned production warehouses.',
      actionAm: 'በቀን እና በምርት መጋዘን መካከል ያጣራል።',
    },
    {
      control: 'Export CSV / Print Preview Icons',
      kind: 'Button',
      actionEn: 'Downloads or prints planned baking schedules and kitchen consumption sheets.',
      actionAm: 'የምርት እቅዶችን በCSV ያወርዳል ወይም በPDF ያትማል።',
    },
    {
      control: 'Add Material / Remove Row / Record Daily Consumption',
      kind: 'Button',
      actionEn: 'Builds and saves daily ingredient requirements directly alongside scheduled production.',
      actionAm: 'የዕለት የጥሬ እቃ ፍላጎትን እና ፍጆታን በማቀድ ያስቀምጣል።',
    },
  ],

  hr: [
    {
      control: 'Single Staff Preview / All Filtered Staff Buttons',
      kind: 'Tab',
      actionEn: 'Toggles between inspecting one employee ID card closely or viewing the entire filtered roster.',
      actionAm: 'የአንድ ሰራተኛ መታወቂያ ወይም የሁሉም የተጣሩ ሰራተኞች መታወቂያ ቅድመ-እይታ ይቀይራል።',
    },
    {
      control: 'Download ID PDF Icon Button',
      kind: 'Button',
      actionEn: 'Exports print-ready employee ID cards with photo, staff ID, role, and bilingual name as PDF.',
      actionAm: 'የሰራተኛ መታወቂያ ካርዶችን ከፎቶ እና ከስም ጋር በPDF ያወርዳል።',
    },
    {
      control: 'Print ID Preview / Select Printer Icon Button',
      kind: 'Button',
      actionEn: 'Opens browser/printer selection to print physical staff ID badges cleanly.',
      actionAm: 'የሰራተኛ መታወቂያዎችን በቀጥታ በፕሪንተር ለማተም ይከፍታል።',
    },
    {
      control: 'Department & Employee Dropdowns',
      kind: 'Filter',
      actionEn: 'Filters badges by Bakery/Injera/Admin department or jumps directly to one employee.',
      actionAm: 'በክፍል ወይም በሰራተኛ ስም መታወቂያዎችን ያጣራል።',
    },
    {
      control: 'Staff Card Quick-Select Buttons',
      kind: 'Button',
      actionEn: 'Clicks any employee chip to load their live front/back ID card preview immediately.',
      actionAm: 'የሰራተኛውን ስም በመንካት መታወቂያውን ወዲያውኑ ያሳያል።',
    },
  ],

  employees: [
    {
      control: 'Department Filter Dropdown',
      kind: 'Filter',
      actionEn: 'Filters the bilingual staff roster by Injera Production, Bakery, or other departments.',
      actionAm: 'የሰራተኞችን ዝርዝር በክፍል (እንጀራ፣ ዳቦ...) ያጣራል።',
    },
    {
      control: 'Staff ID Cards Icon Button',
      kind: 'Button',
      actionEn: 'Jumps directly to the ID Card generator loaded with your employee records.',
      actionAm: 'በቀጥታ ወደ ሰራተኛ መታወቂያ ማተሚያ ይወስዳል።',
    },
    {
      control: 'Print Staff Roster Icon Button',
      kind: 'Button',
      actionEn: 'Prints a clean staff directory PDF with ID numbers, departments, roles, and salaries.',
      actionAm: 'የሰራተኞችን ዝርዝር ከመታወቂያ እና ደመወዝ ጋር በPDF ያትማል።',
    },
    {
      control: 'New Employee Icon Button',
      kind: 'Button',
      actionEn: 'Opens the form to register a new employee with bilingual name, bank account, photo, and CV.',
      actionAm: 'አዲስ ሰራተኛ ከባንክ ቁጥር፣ ፎቶ እና CV ጋር መመዝገቢያ ይከፍታል።',
    },
    {
      control: 'Per-Row Icons (ID Card, Leave, Edit, Remove)',
      kind: 'Icon',
      actionEn: 'Opens that employee ID badge, submits a leave request, edits details, or removes the record.',
      actionAm: 'የሰራተኛውን መታወቂያ ይከፍታል፣ ፈቃድ ይጠይቃል፣ መረጃ ያስተካክላል ወይም ያስወግዳል።',
    },
  ],

  attendance: [
    {
      control: 'Print Attendance Report Icon Button',
      kind: 'Button',
      actionEn: 'Prints daily/monthly shift attendance logs with Present, Late, Absent, and overtime counts.',
      actionAm: 'የዕለት ወይም የወር የስራ ሰዓት ሪፖርትን በPDF ያትማል።',
    },
    {
      control: 'Employee, Shift & Status Dropdowns',
      kind: 'Filter',
      actionEn: 'Selects staff member, shift (Morning, Afternoon, Night Bake), and attendance status.',
      actionAm: 'ሰራተኛ፣ ፈረቃ (ጠዋት/ከሰዓት/ማታ) እና ሁኔታ (ተገኝቷል/አርፍዷል/ቀርቷል) ይመርጣል።',
    },
    {
      control: 'Record Log Icon Button',
      kind: 'Button',
      actionEn: 'Saves the attendance entry and feeds verified overtime hours into monthly Payroll.',
      actionAm: 'የሰዓት ምዝገባውን አስቀምጦ ትርፍ ሰዓትን ወደ ደመወዝ (Payroll) ያስተላልፋል።',
    },
  ],

  leave: [
    {
      control: 'Print Leave Report Icon Button',
      kind: 'Button',
      actionEn: 'Generates a printable PDF summary of employee leave requests and remaining balances.',
      actionAm: 'የሰራተኞችን የፈቃድ ታሪክ እና ቀሪ ፈቃድ በPDF ያትማል።',
    },
    {
      control: 'Employee & Leave Type Dropdowns',
      kind: 'Filter',
      actionEn: 'Selects the applicant and leave type (Annual, Sick, Maternity/Paternity, Emergency).',
      actionAm: 'ሰራተኛውን እና የፈቃድ አይነትን (ዓመታዊ፣ ህመም፣ ወሊድ፣ አስቸኳይ) ይመርጣል።',
    },
    {
      control: 'Request Leave Button',
      kind: 'Button',
      actionEn: 'Submits the leave request into Pending status for HR, GM, or Owner approval.',
      actionAm: 'የፈቃድ ጥያቄውን ለHR/GM/ባለቤት ማጽደቂያ ያስገባል።',
    },
  ],

  payroll: [
    {
      control: 'Branch Filter Dropdown',
      kind: 'Filter',
      actionEn: 'Scopes payroll calculations and PDF sheets to All Branches or a single branch.',
      actionAm: 'የደመወዝ ስሌት እና PDF ሪፖርቶችን ለሁሉም ወይም ለአንድ ቅርንጫፍ ያጣራል።',
    },
    {
      control: 'Run Monthly Payroll Button',
      kind: 'Button',
      actionEn: 'Calculates monthly payroll with Basic/Net salary, progressive PAYE Tax, 7% Employee & 11% Employer Pension.',
      actionAm: 'ወርሃዊ ደመወዝ፣ የገቢ ግብር፣ 7% የሰራተኛ እና 11% የአሰሪ ጡረታ መዋጮ ያሰላል።',
    },
    {
      control: 'Pension PDF (7% + 11%) Icon Button',
      kind: 'Button',
      actionEn: 'Downloads the tax-authority pension contribution list PDF showing 7% employee + 11% employer amounts.',
      actionAm: 'ለግብር ባለስልጣን የሚቀርብ 7% + 11% የጡረታ መዋጮ PDF ሪፖርት ያወርዳል።',
    },
    {
      control: 'Income Tax PDF (PAYE) Icon Button',
      kind: 'Button',
      actionEn: 'Downloads the itemized monthly employee income tax submission list PDF for the tax authority.',
      actionAm: 'ለግብር ባለስልጣን የሚቀርብ የሰራተኞች የገቢ ግብር (PAYE) PDF ሪፖርት ያወርዳል።',
    },
    {
      control: 'Salary Signing Sheet PDF Icon Button',
      kind: 'Button',
      actionEn: 'Prints a monthly payout register with staff ID, net salary received, and signature column.',
      actionAm: 'የሰራተኛ መታወቂያ፣ የተጣራ ደመወዝ እና የፊርማ ቦታ ያለው የክፍያ ሉህ (PDF) ያወርዳል።',
    },
    {
      control: 'Bank Transfer PDF / Preview Bank Sheet / Print Report',
      kind: 'Button',
      actionEn: 'Downloads or previews the consolidated bank disbursement sheet and payroll report.',
      actionAm: 'የባንክ ማስተላለፊያ ሉህ እና የደመወዝ ሪፖርትን ያሳያል ወይም በPDF ያወርዳል።',
    },
    {
      control: 'Approve & Post to Accounting Button',
      kind: 'Button',
      actionEn: 'Locks the payroll run and posts salary, pension, and PAYE expense/liabilities to Accounting.',
      actionAm: 'ደመወዙን አጽድቆ ወደ ሂሳብ መዝገብ (ወጪ እና ዕዳ) በራስ-ሰር ይመዘግባል።',
    },
    {
      control: 'View Payslip Button (Per Row)',
      kind: 'Button',
      actionEn: 'Opens an individual employee payslip breaking down gross, allowances, tax, pension, and net pay.',
      actionAm: 'የአንድን ሰራተኛ ዝርዝር የደመወዝ ወረቀት (Payslip) ይከፍታል።',
    },
  ],

  accounting: [
    {
      control: 'Add GL Account Icon Button',
      kind: 'Button',
      actionEn: 'Creates a new Chart of Accounts ledger code (Asset, Liability, Equity, Revenue, or Expense).',
      actionAm: 'አዲስ የሂሳብ መደብ (GL Account) ይፈጥራል።',
    },
    {
      control: 'Print Report Icon Button',
      kind: 'Button',
      actionEn: 'Prints the currently open individual accounting report cleanly on its own page.',
      actionAm: 'አሁን የተከፈተውን ነጠላ የሂሳብ ሪፖርት በንጹህ PDF ያትማል።',
    },
    {
      control: 'Single-Report Tabs (8 Tabs)',
      kind: 'Tab',
      actionEn: 'Opens Chart of Accounts, GL Journal, Manual Journal Entry, Trial Balance, P&L, Balance Sheet, Cash Flow, or Payroll Expense separately.',
      actionAm: 'የሂሳብ መደቦችን፣ ጆርናል፣ ሙከራ ሚዛን፣ P&L፣ Balance Sheet፣ Cash Flow እና የደመወዝ ወጪን በተናጠል ያሳያል።',
    },
  ],

  expenses: [
    {
      control: 'Sub-Tabs (Operating, Maintenance, Insurance)',
      kind: 'Tab',
      actionEn: 'Switches between Operating & Permanent Expenses, Maintenance Expense Log, and Insurance Records.',
      actionAm: 'በማስኬጃ/ቋሚ ወጪ፣ የጥገና መዝገብ እና የኢንሹራንስ መዝገብ መካከል ይቀይራል።',
    },
    {
      control: 'Branch Rent Save Rent & Record Now Buttons',
      kind: 'Button',
      actionEn: 'Saves separate monthly house/shop rent amounts per branch and posts rent bills immediately.',
      actionAm: 'የእያንዳንዱን ቅርንጫፍ የቤት/ሱቅ ኪራይ ለየብቻ ያስቀምጣል እና ወዲያውኑ ይመዘግባል።',
    },
    {
      control: 'Bills & Payroll / All incl. Rents Toggles',
      kind: 'Toggle',
      actionEn: 'Toggles the summary view between utilities/payroll only or all permanent expenses including rents.',
      actionAm: 'ማጠቃለያውን ኪራይ ሳይጨምር ወይም ኪራይ ጨምሮ እንዲያሳይ ይቀይራል።',
    },
    {
      control: 'Print Expense Report Icon Button',
      kind: 'Button',
      actionEn: 'Generates a printable PDF summary of permanent, operating, maintenance, and insurance expenses.',
      actionAm: 'የቋሚ እና የማስኬጃ ወጪዎችን ማጠቃለያ በPDF ያትማል።',
    },
    {
      control: 'Add Permanent Expense Button',
      kind: 'Button',
      actionEn: 'Adds a recurring monthly schedule (Rent, Water, Electricity, Firewood, Staff Meal, Fuel, etc.).',
      actionAm: 'አዲስ ወርሃዊ ቋሚ ወጪ (ኪራይ፣ ውሃ፣ መብራት፣ ማገዶ፣ ምግብ) ይጨምራል።',
    },
    {
      control: 'Active Toggle / Edit & Delete Schedule Icons',
      kind: 'Icon',
      actionEn: 'Turns a recurring schedule on/off, modifies its monthly amount, or removes the schedule.',
      actionAm: 'ቋሚ ወጪን ያበራል/ያጠፋል፣ መጠኑን ያስተካክላል ወይም ይሰርዛል።',
    },
    {
      control: 'Log Expense Form & Type Filter Buttons',
      kind: 'Button',
      actionEn: 'Logs an ad-hoc expense and filters history by All, Permanent, One-Off, Maintenance, or Insurance.',
      actionAm: 'አዲስ ወጪ ይመዘግባል እንዲሁም ታሪኩን በአይነት ያጣራል።',
    },
  ],

  maintenance_expenses: [
    {
      control: 'Export CSV & Print Report Icon Buttons',
      kind: 'Button',
      actionEn: 'Exports filtered maintenance history to CSV or opens a printable PDF report.',
      actionAm: 'የጥገና ወጪ መዝገቦችን ወደ CSV ያወርዳል ወይም በPDF ያትማል።',
    },
    {
      control: 'Log Maintenance Icon Button',
      kind: 'Button',
      actionEn: 'Records a new vehicle, generator, oven, mixer, IT/POS, or building repair expense.',
      actionAm: 'አዲስ የመኪና፣ ጄነሬተር፣ ኦቭን፣ ሚክሰር፣ IT ወይም የህንጻ ጥገና ወጪ ይመዘግባል።',
    },
    {
      control: 'Quick-Asset Preset Chips (+ Delivery Car, + Generator...)',
      kind: 'Button',
      actionEn: 'Pre-fills the maintenance form instantly for common bakery vehicles, ovens, mixers, CCTV, and routers.',
      actionAm: 'ለመኪና፣ ጄነሬተር፣ ኦቭን፣ ሚክሰር፣ ፍሪጅ እና CCTV ቅጹን በፍጥነት ይሞላል።',
    },
    {
      control: 'Category, Branch & Status Filter Dropdowns',
      kind: 'Filter',
      actionEn: 'Narrows repair logs by asset category, branch location, or Pending/Approved status.',
      actionAm: 'የጥገና መዝገቦችን በምድብ፣ በቅርንጫፍ እና በሁኔታ ያጣራል።',
    },
  ],

  insurance_records: [
    {
      control: 'Export CSV & Print Report Icon Buttons',
      kind: 'Button',
      actionEn: 'Downloads the insurance policy register as CSV or printable PDF.',
      actionAm: 'የኢንሹራንስ ፖሊሲዎችን መዝገብ በCSV ወይም በPDF ያወርዳል።',
    },
    {
      control: 'Add Insurance Policy Icon Button',
      kind: 'Button',
      actionEn: 'Registers a Health, Fire, Liability, Vehicle, or Equipment insurance policy and expiry alert.',
      actionAm: 'የጤና፣ እሳት፣ ተጠያቂነት ወይም መኪና ኢንሹራንስ ፖሊሲ ይመዘግባል።',
    },
    {
      control: 'Type, Branch & Status Filter Dropdowns',
      kind: 'Filter',
      actionEn: 'Filters policies by insurance type, branch, or Active/Expiring Soon/Expired/Cancelled status.',
      actionAm: 'ፖሊሲዎችን በአይነት፣ በቅርንጫፍ እና በሁኔታ (ንቁ/ሊያልቅ የተቃረበ/ያለፈበት) ያጣራል።',
    },
  ],

  financial_reports: [
    {
      control: 'Print Current Report / Print Preview Icon Buttons',
      kind: 'Button',
      actionEn: 'Generates an executive PDF with shop TIN and address for the selected financial statement.',
      actionAm: 'የተመረጠውን የፋይናንስ ሪፖርት ከTIN እና አድራሻ ጋር በPDF ያትማል።',
    },
    {
      control: 'Statement Tabs (5 Tabs)',
      kind: 'Tab',
      actionEn: 'Switches between individual Profit & Loss, Balance Sheet, Cash Flow, Trial Balance, and Payroll Expense reports.',
      actionAm: 'በP&L፣ Balance Sheet፣ Cash Flow፣ Trial Balance እና የደመወዝ ወጪ መካከል ይቀይራል።',
    },
  ],

  business_reports: [
    {
      control: 'Report Type & Branch Filter Dropdowns',
      kind: 'Filter',
      actionEn: 'Chooses among Sales by Product, Branch, Cashier, Inventory, Production, or Supplier reports.',
      actionAm: 'የሪፖርት አይነትን (በምርት፣ ቅርንጫፍ፣ ገንዘብ ተቀባይ...) እና ቅርንጫፍን ይመርጣል።',
    },
    {
      control: 'CSV / Excel Icon Button',
      kind: 'Button',
      actionEn: 'Exports the currently displayed analytical report to a spreadsheet CSV file.',
      actionAm: 'የሚታየውን ሪፖርት ወደ CSV/Excel ያወርዳል።',
    },
    {
      control: 'Print Preview & Select Printer Icon Button',
      kind: 'Button',
      actionEn: 'Opens print preview to save PDF or send directly to a connected USB/office printer.',
      actionAm: 'ሪፖርቱን በPDF ለማስቀመጥ ወይም በፕሪንተር ለማተም ቅድመ-እይታ ይከፍታል።',
    },
  ],

  branches: [
    {
      control: 'Add Branch Icon Button',
      kind: 'Button',
      actionEn: 'Creates a new bakery, retail, or flour-mill branch together with its linked default warehouse.',
      actionAm: 'አዲስ ቅርንጫፍ (ወይም የዱቄት ወፍጮ) ከራሱ ነባሪ መጋዘን ጋር ይፈጥራል።',
    },
  ],

  users: [
    {
      control: 'Export Printable PDF / Export Full CSV Icon Buttons',
      kind: 'Button',
      actionEn: 'Exports the full authorized credentials access sheet (staff + B2B clients) with security warning.',
      actionAm: 'የሰራተኞችን እና የB2B ደንበኞችን የመግቢያ መረጃ (ከደህንነት ማስጠንቀቂያ ጋር) በPDF/CSV ያወርዳል።',
    },
    {
      control: 'Rotate All Passwords Icon Button',
      kind: 'Button',
      actionEn: 'Replaces every database-issued password with a new random 12-character password and logs the audit event.',
      actionAm: 'ሁሉንም የስርዓት የይለፍ ቃላት በአዲስ ባለ 12-ፊደል የይለፍ ቃል ይተካል እና ኦዲት ይመዘግባል።',
    },
    {
      control: 'Generate Username & Password for All Users',
      kind: 'Button',
      actionEn: 'Ensures every staff account has a system username and temporary password generated cleanly.',
      actionAm: 'ለሁሉም ሰራተኞች የተጠቃሚ ስም እና ጊዜያዊ የይለፍ ቃል ያመነጫል።',
    },
    {
      control: 'Role & Branch Dropdowns + Create User',
      kind: 'Button',
      actionEn: 'Creates a new staff login assigned to a role profile and home branch.',
      actionAm: 'አዲስ የተጠቃሚ መለያ ከድርሻ እና ቅርንጫፍ ጋር ይፈጥራል።',
    },
    {
      control: 'Show / Hide Passwords Icon Button (Eye)',
      kind: 'Toggle',
      actionEn: 'Temporarily reveals or masks stored decrypted passwords for authorized administrators only.',
      actionAm: 'የተፈቀደላቸው አስተዳዳሪዎች ብቻ የይለፍ ቃላትን እንዲያዩ ወይም እንዲደብቁ ያደርጋል።',
    },
    {
      control: 'Export All Credentials CSV',
      kind: 'Button',
      actionEn: 'Exports the visible users credential table to CSV for secure offline handoff.',
      actionAm: 'የተጠቃሚዎችን የመግቢያ መረጃ ለደህንነቱ የተጠበቀ ስርጭት በCSV ያወርዳል።',
    },
    {
      control: 'Copy Username / Copy Password Icons',
      kind: 'Icon',
      actionEn: 'Copies a single account username or password to the clipboard in one click.',
      actionAm: 'የአንድ ተጠቃሚ ስም ወይም የይለፍ ቃል በአንድ ንክኪ ይቀዳል።',
    },
    {
      control: 'Generate Password / Suspend (Activate) Buttons',
      kind: 'Button',
      actionEn: 'Resets a single user temporary password or suspends/reactivates their login access.',
      actionAm: 'የአንድን ተጠቃሚ ጊዜያዊ የይለፍ ቃል ያድሳል ወይም መግቢያውን ያግዳል/ይመልሳል።',
    },
  ],

  roles: [
    {
      control: 'Add Role Button',
      kind: 'Button',
      actionEn: 'Creates a custom security role profile with tailored module access rights.',
      actionAm: 'የራሱ የፍቃድ መጠን ያለው አዲስ የስራ ድርሻ (Role) ይፈጥራል።',
    },
    {
      control: 'Role Selector List Buttons (13 Roles)',
      kind: 'Tab',
      actionEn: 'Selects any role profile (Owner, GM, Cashier, Accountant, Head of Sales, etc.) to inspect its matrix.',
      actionAm: 'የፍቃድ ሰንጠረዡን ለማስተካከል አንድ የስራ ድርሻ ይመርጣል።',
    },
    {
      control: 'Permission Matrix Checkboxes',
      kind: 'Toggle',
      actionEn: 'Grants or revokes View, Create, Edit, and Approve permissions per module; saves instantly.',
      actionAm: 'ለእያንዳንዱ ሞጁል የማየት፣ መፍጠር፣ ማስተካከል እና ማጽደቅ ፍቃድን ወዲያውኑ ያስተካክላል።',
    },
  ],

  notifications: [
    {
      control: 'Mark All Read Button',
      kind: 'Button',
      actionEn: 'Clears your personal unread badge across all alerts at once.',
      actionAm: 'ሁሉንም ያልተነበቡ ማሳወቂያዎች በአንድ ጊዜ እንደተነበቡ ምልክት ያደርጋል።',
    },
    {
      control: 'Read Icon Button (Per Alert)',
      kind: 'Button',
      actionEn: 'Marks a single notification as read without clearing unread state for other managers.',
      actionAm: 'አንድን ማሳወቂያ ብቻ ለእርስዎ እንደተነበበ ምልክት ያደርጋል።',
    },
  ],

  settings: [
    {
      control: 'Costing Method Dropdown (FIFO / Weighted Avg)',
      kind: 'Filter',
      actionEn: 'Configures the inventory valuation and COGS calculation method used across sales and reports.',
      actionAm: 'የክምችት ዋጋ ስሌት ዘዴን (FIFO ወይም Weighted Average) ይመርጣል።',
    },
    {
      control: 'Save Configuration Button',
      kind: 'Button',
      actionEn: 'Applies updated company details, TIN, address, VAT rate, and costing rules across PDFs and receipts.',
      actionAm: 'የድርጅት መረጃ፣ TIN፣ አድራሻ፣ 15% VAT እና ቅንብሮችን በሁሉም ደረሰኞች/PDF ላይ ያስቀምጣል።',
    },
  ],

  it_admin: [
    {
      control: 'Export Printable PDF / Export Full CSV / Rotate All Passwords',
      kind: 'Button',
      actionEn: 'Manages the rotated credentials access sheet for all staff and B2B client accounts.',
      actionAm: 'የሁሉንም ሰራተኞች እና የB2B ደንበኞች የመግቢያ መረጃ በPDF/CSV ያወርዳል ወይም ሁሉንም ያድሳል።',
    },
    {
      control: 'Download DirectAdmin ZIP Icon Button',
      kind: 'Button',
      actionEn: 'Downloads the compiled PHP/MySQL deployment archive ready for DirectAdmin or cPanel hosting.',
      actionAm: 'ለDirectAdmin ወይም cPanel ማስተናገጃ የተዘጋጀውን ZIP ፋይል ያወርዳል።',
    },
    {
      control: 'Connect Google Account Icon Button',
      kind: 'Button',
      actionEn: 'Connects cloud identity for optional off-site ERP snapshot backup sync.',
      actionAm: 'ለተጨማሪ የደመና ምትኬ የGoogle መለያ ያገናኛል።',
    },
    {
      control: 'Copy WordPress HTML / Copy /login Embed Icons',
      kind: 'Icon',
      actionEn: 'Copies embed snippets to place the staff ERP login portal onto fikitbakery.com.',
      actionAm: 'ለfikitbakery.com የWordPress መግቢያ ኮድ ይቀዳል።',
    },
    {
      control: 'Create Database Snapshot Button',
      kind: 'Button',
      actionEn: 'Saves a timestamped local SQLite backup archive before major updates or closing.',
      actionAm: 'ከትልቅ ለውጥ በፊት የዳታቤዝ ምትኬ (Snapshot) ይፈጥራል።',
    },
    {
      control: 'Reset Trial to Zero Button',
      kind: 'Button',
      actionEn: 'Administrator-only scoped reset helper for clearing trial operational entries.',
      actionAm: 'ለሙከራ መረጃ ማጽዳት የሚያገለግል የአስተዳዳሪ ቁልፍ (በጥንቃቄ ይጠቀሙ)።',
    },
  ],

  backup_restore: [
    {
      control: 'Export Printable PDF / Export Full CSV / Rotate All Passwords',
      kind: 'Button',
      actionEn: 'Provides authorized backup access to the credentials matrix PDF/CSV and password rotation tool.',
      actionAm: 'የመግቢያ መረጃ PDF/CSV እና የይለፍ ቃል መቀየሪያ መሳሪያዎችን ያቀርባል።',
    },
    {
      control: 'Download DirectAdmin ZIP Icon Button',
      kind: 'Button',
      actionEn: 'Packages the ERP release for self-hosted PHP/MySQL backups and deployments.',
      actionAm: 'ለDirectAdmin/cPanel አገልጋይ የተዘጋጀ ZIP ፋይል ያወርዳል።',
    },
    {
      control: 'Connect Google Account Icon Button',
      kind: 'Button',
      actionEn: 'Links cloud storage authentication to enable off-site Firestore backup syncing.',
      actionAm: 'ወደ Firestore ምትኬ ለመላክ የGoogle መለያ ያገናኛል።',
    },
    {
      control: 'Copy WordPress HTML / Copy /login Embed Icons',
      kind: 'Icon',
      actionEn: 'Copies staff login portal snippets for embedding in WordPress.',
      actionAm: 'የWordPress መግቢያ ኮዶችን ይቀዳል።',
    },
    {
      control: 'Create Database Snapshot Button',
      kind: 'Button',
      actionEn: 'Creates an immediate downloadable SQLite database snapshot for disaster recovery.',
      actionAm: 'አስቸኳይ የSQLite ዳታቤዝ ምትኬ ይፈጥራል።',
    },
    {
      control: 'Reset Trial to Zero Button',
      kind: 'Button',
      actionEn: 'Restricted admin control to reset trial records when transitioning to live operation.',
      actionAm: 'ወደ ቀጥታ ስራ ሲገባ የሙከራ መዝገቦችን ለማጽዳት የሚያገለግል የአስተዳዳሪ ቁልፍ።',
    },
  ],

  audit_logs: [
    {
      control: 'Read-Only Immutable Audit Table',
      kind: 'Toggle',
      actionEn: 'Displays chronological sign-ins, password changes, POS sales, Z-reports, and approvals (cannot be edited or deleted).',
      actionAm: 'ሁሉንም መግቢያዎች፣ የይለፍ ቃል ለውጦች፣ ሽያጮች እና ማጽደቆችን በሰዓት ቅደም ተከተል ያሳያል (ሊሰረዝ አይችልም)።',
    },
    {
      control: 'Global Top-Bar Controls',
      kind: 'Icon',
      actionEn: 'Use Jump to module..., EN/አማርኛ toggle, Dark/Light theme, or Manual (PDF) above while reviewing logs.',
      actionAm: 'መዝገቦቹን ሲመረምሩ ከላይ ያሉትን ፍለጋ፣ ቋንቋ፣ ገጽታ እና PDF መመሪያ ቁልፎች ይጠቀሙ።',
    },
  ],
};
