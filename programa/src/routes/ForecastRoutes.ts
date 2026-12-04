import { Router } from 'express';
import { ForecastController } from '../controllers/ForecastController';
import { allowRoles, requireAuth } from '../middlewares/auth';
import { COMEX_ROLES } from '../constants/roles';

const router = Router();

// Importar pela planilha (.xlsx) = so admin (ferramenta de validacao/migracao); importar DBCorp e as demais escritas = admin/comprador; leitura = equipe COMEX. `comercial` nao entra.
router.post(
  '/forecast/import/workbook/preview',
  requireAuth,
  allowRoles(['admin']),
  ForecastController.previewWorkbook,
);

router.post(
  '/forecast/import/workbook/confirm',
  requireAuth,
  allowRoles(['admin']),
  ForecastController.confirmWorkbook,
);

router.post(
  '/forecast/import/dbcorp/preview',
  requireAuth,
  allowRoles(['admin', 'comprador']),
  ForecastController.previewDbcorp,
);

router.post(
  '/forecast/import/dbcorp/confirm',
  requireAuth,
  allowRoles(['admin', 'comprador']),
  ForecastController.confirmDbcorp,
);

router.get('/forecast/sources', requireAuth, allowRoles(COMEX_ROLES), ForecastController.listSources);
// Prazo real medio por fonte (3C): so leitura, calculado da ultima quinzena DBCorp.
router.get('/forecast/sources/prazo-real', requireAuth, allowRoles(COMEX_ROLES), ForecastController.getPrazoReal);

router.patch(
  '/forecast/sources/:id',
  requireAuth,
  allowRoles(['admin', 'comprador']),
  ForecastController.patchSource,
);

router.get('/forecast/products', requireAuth, allowRoles(COMEX_ROLES), ForecastController.listProducts);

// Produto novo a partir de um pendente de cadastro (3B): cria com fonte/familia/codigos e acrescenta codigo.
router.post(
  '/forecast/products',
  requireAuth,
  allowRoles(['admin', 'comprador']),
  ForecastController.createProduct,
);

router.post(
  '/forecast/products/:id/codigos',
  requireAuth,
  allowRoles(['admin', 'comprador']),
  ForecastController.addProductCode,
);

// Reativa produto inativo (ex.: inativado pelo import da planilha); so o flag, sem mexer em codigos nem marcas.
router.post(
  '/forecast/products/:id/reativar',
  requireAuth,
  allowRoles(['admin', 'comprador']),
  ForecastController.reativarProduto,
);

router.get(
  '/forecast/products/:id/embalagens',
  requireAuth,
  allowRoles(COMEX_ROLES),
  ForecastController.getEmbalagens,
);

// Ultimo preco negociado (proposta vencedora direta mais recente): so leitura, sem AuditLog.
router.get(
  '/forecast/products/:id/ultimo-preco',
  requireAuth,
  allowRoles(COMEX_ROLES),
  ForecastController.getUltimoPreco,
);

router.patch(
  '/forecast/products/:id/embalagens',
  requireAuth,
  allowRoles(['admin', 'comprador']),
  ForecastController.patchEmbalagens,
);

// Marca "compra sob demanda" do produto (PR 6a): sai da lista de compra do relatorio, com o motivo.
router.patch(
  '/forecast/products/:id/compra-sob-demanda',
  requireAuth,
  allowRoles(['admin', 'comprador']),
  ForecastController.patchSobDemanda,
);

// Meses de venda atipica do produto (PR 6c): ficam fora das medias trimestral/semestral. Substitui o conjunto.
router.put(
  '/forecast/products/:id/meses-atipicos',
  requireAuth,
  allowRoles(['admin', 'comprador']),
  ForecastController.putMesesAtipicos,
);

// Demanda do comercial (PR 6d): compra pedida pelo comercial por programacao futura, lancada a mao pelo COMEX.
// Leitura = equipe COMEX; lancar, editar e fechar = admin/comprador. `comercial` nao entra.
router.get(
  '/forecast/commercial-demands',
  requireAuth,
  allowRoles(COMEX_ROLES),
  ForecastController.listDemandasComerciais,
);

router.post(
  '/forecast/commercial-demands',
  requireAuth,
  allowRoles(['admin', 'comprador']),
  ForecastController.createDemandaComercial,
);

router.patch(
  '/forecast/commercial-demands/:id',
  requireAuth,
  allowRoles(['admin', 'comprador']),
  ForecastController.patchDemandaComercial,
);

// Grupos de equivalencia (PR 6b): produtos que sao o mesmo material tem o estoque avaliado somado no relatorio.
// Leitura = equipe COMEX; criar, editar e desfazer = admin/comprador. `comercial` nao entra.
router.get(
  '/forecast/equivalence-groups',
  requireAuth,
  allowRoles(COMEX_ROLES),
  ForecastController.listGruposEquivalencia,
);

router.post(
  '/forecast/equivalence-groups',
  requireAuth,
  allowRoles(['admin', 'comprador']),
  ForecastController.createGrupoEquivalencia,
);

router.patch(
  '/forecast/equivalence-groups/:id',
  requireAuth,
  allowRoles(['admin', 'comprador']),
  ForecastController.patchGrupoEquivalencia,
);

router.delete(
  '/forecast/equivalence-groups/:id',
  requireAuth,
  allowRoles(['admin', 'comprador']),
  ForecastController.deleteGrupoEquivalencia,
);

// Ocasioes que afetam o lead time (feriado, greve, fechamento de porto): por ora so informam no relatorio. Leitura =
// equipe COMEX (com janela, expande a recorrencia); criar, editar e apagar = admin/comprador. `comercial` nao entra.
router.get(
  '/forecast/lead-time-events',
  requireAuth,
  allowRoles(COMEX_ROLES),
  ForecastController.listOcasioes,
);

router.post(
  '/forecast/lead-time-events',
  requireAuth,
  allowRoles(['admin', 'comprador']),
  ForecastController.createOcasiao,
);

router.patch(
  '/forecast/lead-time-events/:id',
  requireAuth,
  allowRoles(['admin', 'comprador']),
  ForecastController.patchOcasiao,
);

router.delete(
  '/forecast/lead-time-events/:id',
  requireAuth,
  allowRoles(['admin', 'comprador']),
  ForecastController.deleteOcasiao,
);

router.get('/forecast/snapshots', requireAuth, allowRoles(COMEX_ROLES), ForecastController.listSnapshots);

router.get(
  '/forecast/snapshots/:id',
  requireAuth,
  allowRoles(COMEX_ROLES),
  ForecastController.getSnapshot,
);

// Excluir quinzena = soft delete; admin/comprador.
router.delete(
  '/forecast/snapshots/:id',
  requireAuth,
  allowRoles(['admin', 'comprador']),
  ForecastController.deleteSnapshot,
);

router.get(
  '/forecast/snapshots/:id/pendentes',
  requireAuth,
  allowRoles(COMEX_ROLES),
  ForecastController.getPendentes,
);

router.get(
  '/forecast/snapshots/:id/relatorio-compras',
  requireAuth,
  allowRoles(COMEX_ROLES),
  ForecastController.getRelatorioCompras,
);

router.get(
  '/forecast/snapshots/:id/relatorio-compras/xlsx',
  requireAuth,
  allowRoles(COMEX_ROLES),
  ForecastController.getRelatorioComprasXlsx,
);

// Candidatos a cotacao (E3): itens fora da lista de compra com demanda, por fonte; leitura = equipe COMEX.
router.get(
  '/forecast/snapshots/:id/candidatos-cotacao',
  requireAuth,
  allowRoles(COMEX_ROLES),
  ForecastController.getCandidatosCotacao,
);

// Quantidade decidida de compra por item e quinzena (PR3): ler = equipe COMEX; gravar/apagar = admin/comprador.
router.get(
  '/forecast/snapshots/:id/decisoes',
  requireAuth,
  allowRoles(COMEX_ROLES),
  ForecastController.listDecisoes,
);

router.put(
  '/forecast/snapshots/:id/decisoes/:productId',
  requireAuth,
  allowRoles(['admin', 'comprador']),
  ForecastController.putDecisao,
);

// Precos fechados dos itens da quinzena (valor, moeda, incoterm, validade e estado): so admin/comprador (o valor nunca sai para os
// demais perfis; eles veem so o selo `precoFixo` do relatorio).
router.get(
  '/forecast/snapshots/:id/precos-fechados',
  requireAuth,
  allowRoles(['admin', 'comprador']),
  ForecastController.getPrecosFechados,
);

// Define ou remove o preco fechado de um produto (so produto com o selo da planilha): admin/comprador.
router.put(
  '/forecast/products/:id/preco-fechado',
  requireAuth,
  allowRoles(['admin', 'comprador']),
  ForecastController.putPrecoFechado,
);

// Destinatarios (Para/Cc) da PO direta: a mesma lista que o envio usa; so leitura, admin/comprador (le o fornecedor e seus contatos).
router.get(
  '/forecast/snapshots/:id/po-preco-fechado/destinatarios',
  requireAuth,
  allowRoles(['admin', 'comprador']),
  ForecastController.getPoPrecoFechadoDestinatarios,
);

// Itens cotados que podem ir junto na PO dos itens de preco fechado (PO conjunta): so leitura, admin/comprador.
router.get(
  '/forecast/snapshots/:id/po-preco-fechado/cotados-elegiveis',
  requireAuth,
  allowRoles(['admin', 'comprador']),
  ForecastController.getPoPrecoFechadoCotadosElegiveis,
);

// PO conjunta pelo caminho inverso (a partir da proposta vencedora da Comparacao): so leitura, admin/comprador. O envio usa o POST abaixo.
router.get(
  '/forecast/po-preco-fechado/proposta/:quoteResponseId',
  requireAuth,
  allowRoles(['admin', 'comprador']),
  ForecastController.getPoConjuntaDaProposta,
);

// PO direta de item de preco fechado (sem cotacao): admin/comprador. Corpo com o PDF em base64 (parser proprio no app.ts).
router.post(
  '/forecast/snapshots/:id/po-preco-fechado',
  requireAuth,
  allowRoles(['admin', 'comprador']),
  ForecastController.postPoPrecoFechado,
);

// Observacao do item no painel (coluna OBS.): gravar = admin/comprador.
router.put(
  '/forecast/snapshots/:id/observacoes/:productId',
  requireAuth,
  allowRoles(['admin', 'comprador']),
  ForecastController.putObservacao,
);

// Cotacoes em lote a partir do Forecast (E4a): uma QuoteRequest por fonte, numa transacao, ja vinculadas ao Forecast.
router.post(
  '/forecast/snapshots/:id/cotacoes',
  requireAuth,
  allowRoles(['admin', 'comprador']),
  ForecastController.postCotacoesLote,
);

// Vincular cotacao EXISTENTE a um item do Forecast (PR2): listar cotacoes abertas do produto, ligar/trocar e desligar. Tudo
// admin/comprador (gestor/viewer leem o resultado pelas decisoes; comercial fica de fora). Desligar so com cotacao aberta.
router.get(
  '/forecast/snapshots/:id/cotacoes-abertas/:productId',
  requireAuth,
  allowRoles(['admin', 'comprador']),
  ForecastController.getCotacoesAbertasParaVinculo,
);

router.put(
  '/forecast/snapshots/:id/vinculo-cotacao/:productId',
  requireAuth,
  allowRoles(['admin', 'comprador']),
  ForecastController.putVinculoCotacao,
);

router.delete(
  '/forecast/snapshots/:id/vinculo-cotacao/:productId',
  requireAuth,
  allowRoles(['admin', 'comprador']),
  ForecastController.deleteVinculoCotacao,
);

// Rascunho da cotacao do Forecast (E5): privado do dono, so admin/comprador (leitura inclusive).
router.get(
  '/forecast/snapshots/:id/rascunho-cotacao',
  requireAuth,
  allowRoles(['admin', 'comprador']),
  ForecastController.getRascunhoCotacao,
);

router.put(
  '/forecast/snapshots/:id/rascunho-cotacao',
  requireAuth,
  allowRoles(['admin', 'comprador']),
  ForecastController.putRascunhoCotacao,
);

router.delete(
  '/forecast/snapshots/:id/rascunho-cotacao',
  requireAuth,
  allowRoles(['admin', 'comprador']),
  ForecastController.deleteRascunhoCotacao,
);

export { router as forecastRoutes };
