// Dados 100% sinteticos do ambiente de demonstracao. SO dados: sem import do Prisma client e sem logica.
// Regras (travadas por tests/seed-demo-data.test.ts): e-mails so em example.com|org|net (subdominios ok); sites so
// https://*.example.com; telefones +55 11 0000-xxxx; CNPJ/taxId nulo ou invalido; nenhum nome real de empresa ou pessoa;
// nenhum campo de senha/token. Datas sao DESLOCAMENTOS (dias/meses) resolvidos pelo seed na hora de rodar.

export type DemoIncoterm = 'EXW' | 'FCA' | 'FAS' | 'FOB' | 'CFR' | 'CIF' | 'CPT' | 'CIP' | 'DAP' | 'DPU' | 'DDP';

export interface DemoSupplier {
  name: string;
  website: string;
  status: 'active' | 'inactive';
  country: string;
  notes: string;
  paymentTermsDays: number;
  acceptedIncoterms: DemoIncoterm[];
  tags: string[];
  contacts: Array<{ name: string; email: string; phone: string; position: string; isPrimary: boolean }>;
}

export interface DemoCatalogItem {
  commercialName: string;
  marketName: string;
  ncm: string;
  dbcorpCode: string;
  familyIndex: number;
}

export interface DemoQuoteItem {
  catalogIndex: number;
  quantity: number;
  unit: string;
  targetPrice: number;
}

export interface DemoQuoteResponse {
  supplierIndex: number;
  // Preco unitario por item da cotacao (mesma ordem de `items`), na moeda da cotacao.
  unitPrices: number[];
  incoterm: DemoIncoterm;
  paymentTermsDays: number;
  leadTimeDays: number;
  freightCost: number;
  insuranceCost: number;
  otherFees: number;
  // Aliquotas em percentual (o motor normaliza).
  importDutyPercent: number;
  ipiPercent: number;
  pisPercent: number;
  cofinsPercent: number;
  originPort: string;
  notes: string;
  submittedDaysAgo: number;
}

export interface DemoQuote {
  requestCode: string;
  productName: string;
  description: string;
  desiredIncoterm: DemoIncoterm[];
  destinationPort: string;
  originPort: string;
  currency: string;
  createdDaysAgo: number;
  // Positivo = no futuro; negativo = ja venceu.
  deadlineDaysFromNow: number;
  status: 'open' | 'closed';
  items: DemoQuoteItem[];
  responses: DemoQuoteResponse[];
  // true = cria a comparacao (pesos padrao do motor) e marca o vencedor; so faz sentido em cotacao fechada.
  withComparison: boolean;
}

export interface DemoCommercialRequest {
  customerName: string;
  notes: string;
  status: 'pending' | 'quoting';
  createdDaysAgo: number;
  items: Array<{ catalogIndex: number; quantity: number; unit: string; targetPrice: number; targetCurrency: string }>;
}

export interface DemoForecastProduct {
  name: string;
  catalogIndex: number;
  code: string;
  packagingLabel: string;
  packagingQtyKg: number;
  // Venda mensal em kg, do mais antigo (base-12) ao mais recente (base-1).
  monthlySalesKg: number[];
  stockKg: number;
  currentMonthSalesKg: number;
  arrivalKg: number;
  marginPercent: number;
}

export interface DemoIndentRequest {
  clientIndex: number;
  status: 'NOVA' | 'COTACAO';
  ownerName: string;
  createdDaysAgo: number;
  items: Array<{ productIndex: number; description: string; quantityKg: number }>;
  draftQuote: {
    supplierIndex: number;
    currency: string;
    incoterm: DemoIncoterm;
    destination: string;
  } | null;
}

export const DEMO_DATA = {
  companyProfile: {
    companyName: 'Demo Comercio Exterior Ltda',
    tradeName: 'Demo Comex',
    // Invalido de proposito (falha no digito verificador).
    taxId: '12.345.678/0001-00',
    addressLine1: 'Rua Exemplo, 100',
    addressLine2: 'Sala 10',
    city: 'Sao Paulo',
    state: 'SP',
    postalCode: '00000-000',
    country: 'Brazil',
    purchasingEmail: 'compras@demo.example.com',
    purchasingPhone: '+55 11 0000-0000',
    website: 'https://demo.example.com',
  },

  suppliers: [
    {
      name: 'Fornecedor Demo Alfa',
      website: 'https://alfa.example.com',
      status: 'active',
      country: 'China',
      notes: 'Fornecedor ficticio para demonstracao (aditivos e conservantes).',
      paymentTermsDays: 30,
      acceptedIncoterms: ['FOB', 'CIF', 'CFR'],
      tags: ['demo', 'preco competitivo'],
      contacts: [
        { name: 'Contato Alfa Um', email: 'vendas@alfa.example.com', phone: '+55 11 0000-0001', position: 'Vendas', isPrimary: true },
        { name: 'Contato Alfa Dois', email: 'logistica@alfa.example.com', phone: '+55 11 0000-0002', position: 'Logistica', isPrimary: false },
      ],
    },
    {
      name: 'Fornecedor Demo Beta',
      website: 'https://beta.example.com',
      status: 'active',
      country: 'India',
      notes: 'Fornecedor ficticio para demonstracao (acidulantes).',
      paymentTermsDays: 45,
      acceptedIncoterms: ['EXW', 'FCA', 'FOB'],
      tags: ['demo', 'prazo longo'],
      contacts: [
        { name: 'Contato Beta Um', email: 'sales@beta.example.com', phone: '+55 11 0000-0003', position: 'Sales', isPrimary: true },
      ],
    },
    {
      name: 'Fornecedor Demo Gama',
      website: 'https://gama.example.com',
      status: 'active',
      country: 'Germany',
      notes: 'Fornecedor ficticio para demonstracao (solventes).',
      paymentTermsDays: 60,
      acceptedIncoterms: ['DAP', 'DDP', 'CIF'],
      tags: ['demo', 'entrega rapida'],
      contacts: [
        { name: 'Contato Gama Um', email: 'export@gama.example.net', phone: '+55 11 0000-0004', position: 'Export', isPrimary: true },
        { name: 'Contato Gama Dois', email: 'suporte@gama.example.net', phone: '+55 11 0000-0005', position: 'Suporte', isPrimary: false },
      ],
    },
    {
      name: 'Fornecedor Demo Delta',
      website: 'https://delta.example.com',
      status: 'active',
      country: 'Spain',
      notes: 'Fornecedor ficticio para demonstracao (glicois).',
      paymentTermsDays: 30,
      acceptedIncoterms: ['FCA', 'CPT', 'CIP', 'DAP'],
      tags: ['demo'],
      contacts: [
        { name: 'Contato Delta Um', email: 'ventas@delta.example.com', phone: '+55 11 0000-0006', position: 'Ventas', isPrimary: true },
      ],
    },
    {
      name: 'Fornecedor Demo Epsilon',
      website: 'https://epsilon.example.com',
      status: 'inactive',
      country: 'Turkey',
      notes: 'Fornecedor ficticio inativo (exemplo de cadastro desativado).',
      paymentTermsDays: 30,
      acceptedIncoterms: ['EXW', 'FOB'],
      tags: ['demo', 'inativo'],
      contacts: [
        { name: 'Contato Epsilon Um', email: 'info@epsilon.example.com', phone: '+55 11 0000-0007', position: 'Comercial', isPrimary: true },
      ],
    },
  ] satisfies DemoSupplier[],

  families: ['Acidulantes', 'Conservantes', 'Solventes'],

  catalogItems: [
    { commercialName: 'Acido Citrico', marketName: 'ACIDO CITRICO ANIDRO DEMO', ncm: '2918.14.00', dbcorpCode: 'DEMO-0001', familyIndex: 0 },
    { commercialName: 'Acido Latico', marketName: 'ACIDO LATICO 80 DEMO', ncm: '2918.11.00', dbcorpCode: 'DEMO-0002', familyIndex: 0 },
    { commercialName: 'Benzoato de Sodio', marketName: 'BENZOATO DE SODIO DEMO', ncm: '2916.31.10', dbcorpCode: 'DEMO-0003', familyIndex: 1 },
    { commercialName: 'Sorbato de Potassio', marketName: 'SORBATO DE POTASSIO DEMO', ncm: '2916.19.00', dbcorpCode: 'DEMO-0004', familyIndex: 1 },
    { commercialName: 'Propilenoglicol', marketName: 'PROPILENOGLICOL USP DEMO', ncm: '2905.32.00', dbcorpCode: 'DEMO-0005', familyIndex: 2 },
    { commercialName: 'Glicerina', marketName: 'GLICERINA BIDESTILADA DEMO', ncm: '1520.00.10', dbcorpCode: 'DEMO-0006', familyIndex: 2 },
    { commercialName: 'Etanol Anidro', marketName: 'ETANOL ANIDRO DEMO', ncm: '2207.10.10', dbcorpCode: 'DEMO-0007', familyIndex: 2 },
    { commercialName: 'Acetato de Etila', marketName: 'ACETATO DE ETILA DEMO', ncm: '2915.31.00', dbcorpCode: 'DEMO-0008', familyIndex: 2 },
  ] satisfies DemoCatalogItem[],

  // Taxas fictícias (source 'DEMO'), do mais antigo ao mais recente, nos ultimos 5 dias uteis.
  exchangeRates: [
    { currency: 'USD', ratesToBrl: [5.1, 5.12, 5.08, 5.15, 5.14] },
    { currency: 'EUR', ratesToBrl: [5.5, 5.52, 5.48, 5.56, 5.55] },
    { currency: 'CNY', ratesToBrl: [0.7, 0.71, 0.7, 0.72, 0.71] },
  ],
  // Taxa USD usada nas respostas das cotacoes demo (nao e leitura de mercado).
  quoteUsdRate: 5.14,

  quotes: [
    {
      // A: aberta, sem resposta (para disparar ao vivo).
      requestCode: 'QR-DEMO-0001',
      productName: 'Acidulantes - lote de demonstracao',
      description: 'Cotacao ficticia aberta e sem respostas, pronta para disparo ao vivo.',
      desiredIncoterm: ['CIF', 'FOB'],
      destinationPort: 'Santos',
      originPort: 'Shanghai',
      currency: 'USD',
      createdDaysAgo: 1,
      deadlineDaysFromNow: 7,
      status: 'open',
      items: [
        { catalogIndex: 0, quantity: 20000, unit: 'KG', targetPrice: 1.2 },
        { catalogIndex: 1, quantity: 10000, unit: 'KG', targetPrice: 1.5 },
      ],
      responses: [],
      withComparison: false,
    },
    {
      // B: aberta com 3 respostas (para comparar ao vivo).
      requestCode: 'QR-DEMO-0002',
      productName: 'Conservantes - lote de demonstracao',
      description: 'Cotacao ficticia aberta com tres respostas, pronta para comparar ao vivo.',
      desiredIncoterm: ['CIF', 'FOB', 'CFR'],
      destinationPort: 'Santos',
      originPort: 'Shanghai',
      currency: 'USD',
      createdDaysAgo: 6,
      deadlineDaysFromNow: 5,
      status: 'open',
      items: [
        { catalogIndex: 2, quantity: 10000, unit: 'KG', targetPrice: 1.5 },
        { catalogIndex: 3, quantity: 5000, unit: 'KG', targetPrice: 3.2 },
      ],
      responses: [
        {
          supplierIndex: 0,
          unitPrices: [1.45, 3.2],
          incoterm: 'CIF',
          paymentTermsDays: 30,
          leadTimeDays: 40,
          freightCost: 1800,
          insuranceCost: 200,
          otherFees: 300,
          importDutyPercent: 14,
          ipiPercent: 5,
          pisPercent: 2.1,
          cofinsPercent: 9.65,
          originPort: 'Shanghai',
          notes: 'Inclui seguro internacional.',
          submittedDaysAgo: 3,
        },
        {
          supplierIndex: 1,
          unitPrices: [1.4, 3.3],
          incoterm: 'FOB',
          paymentTermsDays: 45,
          leadTimeDays: 45,
          freightCost: 2400,
          insuranceCost: 0,
          otherFees: 250,
          importDutyPercent: 14,
          ipiPercent: 5,
          pisPercent: 2.1,
          cofinsPercent: 9.65,
          originPort: 'Nhava Sheva',
          notes: 'Frete e seguro por conta do comprador.',
          submittedDaysAgo: 2,
        },
        {
          supplierIndex: 2,
          unitPrices: [1.6, 3.5],
          incoterm: 'DAP',
          paymentTermsDays: 60,
          leadTimeDays: 30,
          freightCost: 0,
          insuranceCost: 0,
          otherFees: 400,
          importDutyPercent: 14,
          ipiPercent: 5,
          pisPercent: 2.1,
          cofinsPercent: 9.65,
          originPort: 'Hamburg',
          notes: 'Entrega no destino, desembaraco por conta do comprador.',
          submittedDaysAgo: 1,
        },
      ],
      withComparison: false,
    },
    {
      // C: fechada, com comparacao e vencedor.
      requestCode: 'QR-DEMO-0003',
      productName: 'Solventes - lote de demonstracao',
      description: 'Cotacao ficticia fechada, com comparacao executada e fornecedor vencedor.',
      desiredIncoterm: ['CIF', 'DAP'],
      destinationPort: 'Santos',
      originPort: 'Hamburg',
      currency: 'USD',
      createdDaysAgo: 25,
      deadlineDaysFromNow: -15,
      status: 'closed',
      items: [
        { catalogIndex: 4, quantity: 12000, unit: 'KG', targetPrice: 2.1 },
        { catalogIndex: 5, quantity: 8000, unit: 'KG', targetPrice: 1.8 },
      ],
      responses: [
        {
          supplierIndex: 2,
          unitPrices: [2.05, 1.75],
          incoterm: 'DAP',
          paymentTermsDays: 60,
          leadTimeDays: 28,
          freightCost: 0,
          insuranceCost: 0,
          otherFees: 350,
          importDutyPercent: 12,
          ipiPercent: 5,
          pisPercent: 2.1,
          cofinsPercent: 9.65,
          originPort: 'Hamburg',
          notes: 'Entrega no destino.',
          submittedDaysAgo: 20,
        },
        {
          supplierIndex: 3,
          unitPrices: [2.1, 1.7],
          incoterm: 'CIP',
          paymentTermsDays: 30,
          leadTimeDays: 35,
          freightCost: 1500,
          insuranceCost: 180,
          otherFees: 300,
          importDutyPercent: 12,
          ipiPercent: 5,
          pisPercent: 2.1,
          cofinsPercent: 9.65,
          originPort: 'Barcelona',
          notes: 'Seguro incluso.',
          submittedDaysAgo: 19,
        },
        {
          supplierIndex: 0,
          unitPrices: [2.2, 1.85],
          incoterm: 'FOB',
          paymentTermsDays: 30,
          leadTimeDays: 50,
          freightCost: 2600,
          insuranceCost: 0,
          otherFees: 280,
          importDutyPercent: 12,
          ipiPercent: 5,
          pisPercent: 2.1,
          cofinsPercent: 9.65,
          originPort: 'Shanghai',
          notes: 'Frete por conta do comprador.',
          submittedDaysAgo: 18,
        },
      ],
      withComparison: true,
    },
    {
      // D: aberta com prazo vencendo.
      requestCode: 'QR-DEMO-0004',
      productName: 'Acido latico e etanol - lote de demonstracao',
      description: 'Cotacao ficticia aberta com prazo de resposta vencendo.',
      desiredIncoterm: ['FOB'],
      destinationPort: 'Paranagua',
      originPort: 'Barcelona',
      currency: 'USD',
      createdDaysAgo: 9,
      deadlineDaysFromNow: 1,
      status: 'open',
      items: [
        { catalogIndex: 1, quantity: 6000, unit: 'KG', targetPrice: 1.6 },
        { catalogIndex: 6, quantity: 15000, unit: 'KG', targetPrice: 0.9 },
      ],
      responses: [
        {
          supplierIndex: 1,
          unitPrices: [1.65, 0.95],
          incoterm: 'FCA',
          paymentTermsDays: 45,
          leadTimeDays: 42,
          freightCost: 1200,
          insuranceCost: 0,
          otherFees: 150,
          importDutyPercent: 14,
          ipiPercent: 5,
          pisPercent: 2.1,
          cofinsPercent: 9.65,
          originPort: 'Nhava Sheva',
          notes: 'Resposta parcial; aguarda confirmacao de volume.',
          submittedDaysAgo: 4,
        },
      ],
      withComparison: false,
    },
  ] satisfies DemoQuote[],

  commercialRequests: [
    {
      customerName: 'Cliente Demo Industrial A',
      notes: 'Solicitacao ficticia aguardando triagem da equipe de Comex.',
      status: 'pending',
      createdDaysAgo: 2,
      items: [
        { catalogIndex: 0, quantity: 5000, unit: 'KG', targetPrice: 1.3, targetCurrency: 'USD' },
        { catalogIndex: 2, quantity: 2000, unit: 'KG', targetPrice: 1.5, targetCurrency: 'USD' },
      ],
    },
    {
      customerName: 'Cliente Demo Industrial B',
      notes: 'Solicitacao ficticia ja em cotacao com fornecedores.',
      status: 'quoting',
      createdDaysAgo: 5,
      items: [{ catalogIndex: 4, quantity: 8000, unit: 'KG', targetPrice: 2.2, targetCurrency: 'USD' }],
    },
  ] satisfies DemoCommercialRequest[],

  forecast: {
    source: {
      name: 'FONTE DEMO ALFA',
      supplierIndex: 0,
      readinessDays: 10,
      holidaysDays: 0,
      shippingDays: 5,
      transitDays: 35,
      clearanceDays: 10,
      leadTimeDays: 60,
      countryCode: 'CN',
    },
    products: [
      { name: 'ACIDO CITRICO ANIDRO DEMO', catalogIndex: 0, code: 'DEMO-F001', packagingLabel: 'SACO 25 KG', packagingQtyKg: 25, monthlySalesKg: [8000, 8500, 9000, 8800, 9200, 9500, 9000, 9400, 9800, 10000, 9600, 10200], stockKg: 22000, currentMonthSalesKg: 4000, arrivalKg: 20000, marginPercent: 0.25 },
      { name: 'ACIDO LATICO 80 DEMO', catalogIndex: 1, code: 'DEMO-F002', packagingLabel: 'BOMBONA 25 KG', packagingQtyKg: 25, monthlySalesKg: [3000, 3200, 3100, 3300, 3400, 3500, 3300, 3600, 3700, 3500, 3800, 3900], stockKg: 9000, currentMonthSalesKg: 1500, arrivalKg: 0, marginPercent: 0.22 },
      { name: 'BENZOATO DE SODIO DEMO', catalogIndex: 2, code: 'DEMO-F003', packagingLabel: 'SACO 25 KG', packagingQtyKg: 25, monthlySalesKg: [5000, 5200, 5100, 5400, 5300, 5600, 5500, 5700, 5900, 6000, 5800, 6200], stockKg: 12000, currentMonthSalesKg: 2800, arrivalKg: 10000, marginPercent: 0.3 },
      { name: 'SORBATO DE POTASSIO DEMO', catalogIndex: 3, code: 'DEMO-F004', packagingLabel: 'SACO 25 KG', packagingQtyKg: 25, monthlySalesKg: [2000, 2100, 2200, 2000, 2300, 2400, 2200, 2500, 2600, 2400, 2700, 2800], stockKg: 3000, currentMonthSalesKg: 1200, arrivalKg: 0, marginPercent: 0.28 },
      { name: 'PROPILENOGLICOL USP DEMO', catalogIndex: 4, code: 'DEMO-F005', packagingLabel: 'TAMBOR 215 KG', packagingQtyKg: 215, monthlySalesKg: [6000, 6400, 6200, 6600, 6800, 7000, 6700, 7200, 7400, 7100, 7600, 7800], stockKg: 30000, currentMonthSalesKg: 3300, arrivalKg: 21500, marginPercent: 0.2 },
      { name: 'GLICERINA BIDESTILADA DEMO', catalogIndex: 5, code: 'DEMO-F006', packagingLabel: 'TAMBOR 250 KG', packagingQtyKg: 250, monthlySalesKg: [4000, 4100, 4300, 4200, 4500, 4600, 4400, 4700, 4900, 4800, 5000, 5100], stockKg: 8000, currentMonthSalesKg: 2200, arrivalKg: 0, marginPercent: 0.18 },
    ] satisfies DemoForecastProduct[],
  },

  indent: {
    clients: [
      // cnpj nulo = "CNPJ pendente" (nenhum CNPJ, nem ficticio).
      { name: 'Cliente Demo Industrial A', cnpj: null, city: 'Sao Paulo', ownerName: 'Responsavel Demo Um' },
      { name: 'Cliente Demo Industrial B', cnpj: null, city: 'Campinas', ownerName: 'Responsavel Demo Dois' },
    ],
    suppliers: [
      {
        name: 'Fabricante Demo Oriente',
        country: 'China',
        contactName: 'Contato Oriente',
        type: 'FABRICANTE',
        defaultCurrency: 'USD',
        defaultIncoterm: 'CFR',
        contactEmails: ['vendas@oriente.example.com'],
      },
      {
        name: 'Trading Demo Europa',
        country: 'Germany',
        contactName: 'Contato Europa',
        type: 'TRADING',
        defaultCurrency: 'USD',
        defaultIncoterm: 'FOB',
        contactEmails: ['sales@europa.example.com'],
      },
    ],
    products: [
      { name: 'Dioxido de Titanio', acronym: 'TiO2', manufacturer: 'Fabricante Demo Oriente', cas: '13463-67-7', supplierIndexes: [0] },
      { name: 'Acido Citrico Monoidratado', acronym: null, manufacturer: 'Trading Demo Europa', cas: '5949-29-1', supplierIndexes: [1] },
      { name: 'Resina Acrilica Demo', acronym: null, manufacturer: null, cas: null, supplierIndexes: [0, 1] },
    ],
    requests: [
      {
        clientIndex: 0,
        status: 'NOVA',
        ownerName: 'Responsavel Demo Um',
        createdDaysAgo: 1,
        items: [
          { productIndex: 0, description: 'Dioxido de Titanio - 25 kg', quantityKg: 5000 },
          { productIndex: 2, description: 'Resina Acrilica Demo - tambor', quantityKg: 2000 },
        ],
        draftQuote: null,
      },
      {
        clientIndex: 1,
        status: 'COTACAO',
        ownerName: 'Responsavel Demo Dois',
        createdDaysAgo: 4,
        items: [
          { productIndex: 1, description: 'Acido Citrico Monoidratado - saco 25 kg', quantityKg: 10000 },
          { productIndex: 2, description: 'Resina Acrilica Demo - bombona', quantityKg: 3000 },
        ],
        draftQuote: { supplierIndex: 1, currency: 'USD', incoterm: 'FOB', destination: 'Santos' },
      },
    ] satisfies DemoIndentRequest[],
  },
};

export type DemoData = typeof DEMO_DATA;

// Prefixo do codigo das cotacoes demo: o seed usa para detectar que ja rodou (re-execucao nao duplica).
export const DEMO_QUOTE_CODE_PREFIX = 'QR-DEMO-';
