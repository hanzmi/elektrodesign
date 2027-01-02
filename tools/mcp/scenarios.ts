import type { ToolName } from '../../apps/web/src/mcpTools';

/**
 * Co jde udělat v aplikaci a jak se k tomu dostane klient MCP. Úplnost hlídá coverage.test.ts proti
 * zdrojovým kódům: nová obrazovka, tlačítko v ribbonu, export, import, automatický návrh, příkaz
 * nebo nástroj bez zařazení test neprojde.
 */

/** Náhrada přes MCP, záměrná výjimka, nebo přiznaná mezera. Výjimka i mezera musí mít důvod. */
export type Way = { mcp: ToolName[]; note?: string } | { except: string } | { gap: string };

export interface Scenario {
  name: string;
  /** Soubory v apps/web/src, které scénář zobrazují. */
  files: string[];
  tools: ToolName[];
  /** Celé typy příkazů, nebo předpona zakončená tečkou. Každý příkaz patří právě jednomu scénáři. */
  commands?: string[];
  /** Klíče popisků tlačítek `<Big>` v ribbonu, u skládaných klíčů jejich pevný začátek. */
  ribbon?: string[];
  /** Funkce propose*, plan* a diff* volané z GUI. */
  automation?: Record<string, Way>;
  /** Stažení a tisk: soubor → jedna položka za každé volání nebo odkaz ke stažení. */
  outputs?: Record<string, { what: string; way: Way }[]>;
  /** Pole pro výběr souboru: soubor → jedna položka za každé pole. */
  inputs?: Record<string, { what: string; way: Way }[]>;
  /** Proč scénář nemá žádný nástroj ani příkaz. */
  except?: string;
}

const LOCAL_FILE = 'Soubor z počítače vybírá uživatel, klient k němu nemá přístup.';
const DOCUMENT: Way = { mcp: ['export_document'], note: 'Stejné listy jako z aplikace.' };
const POINTER = 'Pomůcka pro kreslení ukazatelem. Klient zadá výsledné hodnoty v mm.';

export const scenarios: Scenario[] = [
  {
    name: 'Viditelnost modulů',
    tools: [],
    files: ['professions.ts'],
    except: 'Místní preference nabídky v prohlížeči. Nemění projekt ani oprávnění MCP.',
  },
  {
    name: 'Projekt a nastavení',
    files: ['StartProject.tsx', 'editor/ProjectGuide.tsx'],
    tools: ['project_summary', 'read_project_section', 'list_editor_commands'],
    commands: ['project.rename', 'project.updateSettings', 'project.setRuleOverride'],
    ribbon: ['setup.title', 'setup.save'],
    outputs: {
      'App.tsx': [
        {
          what: 'projekt .edc',
          way: { except: 'Celý soubor obsahuje i deník, faktury a přílohy. Ukládá ho uživatel.' },
        },
      ],
      'bom-export.ts': [
        {
          what: 'soupis prvků XLSX',
          way: { mcp: ['bill_of_materials'], note: 'Stejné řádky a ceny jako data.' },
        },
      ],
    },
    inputs: { 'App.tsx': [{ what: 'projekt .edc', way: { except: LOCAL_FILE } }] },
  },
  {
    name: 'Moje stavby',
    files: ['ProjectLibrary.tsx'],
    tools: [],
    except:
      'Odkaz platí jen pro otevřený projekt. Ostatní stavby, jejich přepínání a mazání zůstávají uživateli.',
  },
  {
    name: 'Rychlé hledání a oblíbené',
    files: ['QuickSearch.tsx', 'objectSearch.ts', 'functions.ts'],
    tools: ['find_objects'],
  },
  {
    name: 'Zobrazení na stavbě',
    files: [
      'editor/OnSite.tsx',
      'editor/FoundationBrowse.tsx',
      'editor/usePanZoom.ts',
      'onSite.ts',
      'onSiteChecks.ts',
    ],
    tools: ['find_objects', 'render_plan', 'export_document'],
  },
  {
    name: 'Místní nabídka, mazání a historie',
    files: [
      'HistoryPanel.tsx',
      'historyText.ts',
      'objectActions.ts',
      'editor/ObjectMenu.tsx',
      'editor/RemoveButton.tsx',
    ],
    tools: ['list_history', 'undo_proposal', 'preview_edit'],
  },
  {
    name: 'Sdílení stavby',
    files: ['SharePeople.tsx'],
    tools: [],
    except: 'Pozvánka obsahuje klíč ke stavbě. Lidi zve a práva jim mění jen uživatel.',
  },
  {
    name: 'Zálohy a obnova',
    files: ['BackupList.tsx'],
    tools: ['list_backups', 'compare_backup', 'preview_create_backup', 'preview_restore_backup'],
    outputs: {
      'BackupList.tsx': [
        { what: 'záloha .edc', way: { except: 'Obsahuje soukromá data. Stahuje ji uživatel.' } },
      ],
    },
  },
  {
    name: 'Import půdorysu a podklad',
    files: [
      'import/ImportDialog.tsx',
      'import/pdf-lazy.ts',
      'import/pdf.ts',
      'import/raster.ts',
      'import/raster.worker.ts',
      'import/scan.ts',
      'import/photo.ts',
    ],
    tools: ['list_geometry'],
    commands: ['plan.', 'importProfile.', 'floor.setUnderlay', 'floor.updateUnderlay'],
    automation: {
      proposeImport: { except: LOCAL_FILE },
      proposeRasterImport: { except: LOCAL_FILE },
    },
    inputs: {
      'import/ImportDialog.tsx': [{ what: 'DXF, PDF nebo obrázek', way: { except: LOCAL_FILE } }],
    },
  },
  {
    name: 'Kontrola návrhů z importu',
    files: ['editor/ReviewPanel.tsx'],
    tools: ['list_geometry', 'read_project_section'],
    commands: ['review.'],
  },
  {
    name: 'Podlaží a skladby',
    files: ['editor/ConduitLayers.tsx'],
    tools: ['list_geometry', 'project_summary'],
    commands: [
      'floor.add',
      'floor.conduitLayers',
      'floor.remove',
      'floor.setFlags',
      'floor.setPlacement',
      'floor.update',
    ],
  },
  {
    name: 'Stěny a otvory',
    files: [
      'editor/WallDimensions.tsx',
      'editor/WallElevation.tsx',
      'editor/RoomPdf.tsx',
      'editor/OpeningDimensions.tsx',
      'editor/PortalHeight.tsx',
      'editor/SlidingPanels.tsx',
      'export/wall-pdf.ts',
    ],
    tools: ['list_geometry', 'render_plan', 'export_document'],
    commands: ['wall.', 'wallNode.', 'opening.'],
    automation: { planWallMove: { except: POINTER } },
    outputs: {
      'export/wall-pdf.ts': [{ what: 'pohledy na stěny PDF', way: DOCUMENT }],
    },
  },
  {
    name: 'Místnosti',
    files: ['editor/ToolCatalog.tsx', 'editor/Levels.tsx'],
    tools: ['list_geometry', 'render_plan'],
    commands: ['room.'],
  },
  {
    name: 'Zdivo a kladečský plán',
    files: [
      'editor/MasonryDialog.tsx',
      'editor/MasonryOrder.tsx',
      'editor/RingReport.tsx',
      'editor/WallDialog.tsx',
    ],
    commands: ['project.setMasonrySpec'],
    tools: ['masonry_plan', 'masonry_order', 'list_product_catalogs'],
    outputs: {
      'editor/MasonryDialog.tsx': [
        {
          what: 'kladečský plán CSV',
          way: { mcp: ['masonry_plan'], note: 'Stejné díly jako data.' },
        },
      ],
    },
  },
  {
    // Přepnutí pracovní plochy, dočasné odkrytí výběru a přechod kamery jsou místní stav zobrazení.
    // Zaměření otvoru a obrácení pohledu využívají opening.normal ze space_check.
    name: 'Náhled stavby ve 3D',
    files: [
      'editor/BuildingPreview.tsx',
      'editor/Building3D.tsx',
      'editor/OpeningModel.tsx',
      'editor/BuildingSection.tsx',
      'editor/SpaceCheck.tsx',
    ],
    commands: ['passage.'],
    tools: ['space_check', 'list_geometry', 'gui_screenshot'],
  },
  {
    name: 'Vybavení a nábytek',
    files: [
      'editor/EquipmentPanel.tsx',
      'editor/EquipmentHandles.tsx',
      'editor/EquipmentTools.tsx',
      'editor/Furniture.tsx',
      'editor/ModelLibrary.tsx',
      'editor/ModelPreview.tsx',
      'editor/model-three.ts',
      'modelStore.ts',
    ],
    tools: ['read_project_section', 'equipment_check', 'visual_check', 'preview_edit'],
    commands: ['equipment.'],
    inputs: {
      'editor/ModelLibrary.tsx': [{ what: 'soubor 3D modelu', way: { except: LOCAL_FILE } }],
    },
  },
  {
    name: 'Pozemek a terén',
    files: ['editor/PlotWorkspace.tsx', 'editor/PlotSurvey.tsx', 'editor/plot-base.tsx'],
    tools: ['plot_check', 'read_private_section', 'preview_edit'],
    commands: ['plot.', 'georef.'],
  },
  {
    name: 'Sada stavebních výkresů',
    files: ['editor/DrawingSetPage.tsx', 'editor/useDrawings.ts', 'export/drawing-set.ts'],
    tools: ['drawing_set', 'export_document', 'preview_edit'],
    commands: ['drawing.'],
    outputs: {
      'editor/DrawingSetPage.tsx': [{ what: 'sada výkresů PDF, DXF a SVG', way: DOCUMENT }],
    },
  },
  {
    name: 'Hromosvod a ochranná pásma',
    files: ['editor/ProtectionPanel.tsx'],
    tools: ['read_project_section'],
    commands: ['protection.'],
  },
  {
    name: 'Prvky a rámečky',
    files: [
      'editor/DeviceProperties.tsx',
      'editor/DeviceGroup.tsx',
      'editor/BulkEdit.tsx',
      'bulkEdit.ts',
      'editor/DeviceLayer.tsx',
      'editor/PlanLabel.tsx',
      'editor/SocketDimensions.tsx',
      'editor/SocketRow.tsx',
      'editor/SocketLoad.tsx',
      'editor/RoomAssistant.tsx',
      'editor/RoomCopyDialog.tsx',
    ],
    tools: [
      'list_devices',
      'preview_add_devices',
      'preview_bulk_edit',
      'preview_changes',
      'list_geometry',
    ],
    commands: ['device.', 'assembly.', 'project.updatePlacementDefaults'],
    automation: {
      proposeDevicePlacement: { except: POINTER },
      planDeviceGroup: { mcp: ['preview_edit', 'preview_changes'] },
      planBulk: { mcp: ['preview_bulk_edit'] },
      planRoomCopy: { mcp: ['preview_edit', 'preview_changes'] },
      proposeBlinds: { mcp: ['preview_edit'], note: 'Příkaz device.proposeBlinds.' },
    },
  },
  {
    name: 'Katalog výrobků',
    files: ['editor/CatalogPanel.tsx', 'editor/CatalogSymbol.tsx'],
    tools: [
      'list_products',
      'list_catalog',
      'list_product_catalogs',
      'preview_products',
      'preview_catalog_items',
    ],
    commands: ['catalog.'],
    inputs: {
      'editor/CatalogPanel.tsx': [
        {
          what: 'ceník CSV',
          way: { mcp: ['preview_products'], note: 'Položky se zadají jako data, ne souborem.' },
        },
      ],
    },
  },
  {
    name: 'Připojení, spínače a obvody',
    files: [
      'editor/ConnectPopover.tsx',
      'editor/DisconnectButton.tsx',
      'editor/LinkLayer.tsx',
      'editor/SwitchTerminals.tsx',
      'editor/Topology.tsx',
    ],
    tools: ['list_circuits', 'preview_wiring'],
    commands: ['connection.', 'controlLink.', 'circuit.'],
    automation: {
      planBusLink: { mcp: ['preview_edit'], note: 'Entita busMember.' },
      planConnectBehind: {
        mcp: ['preview_edit'],
        note: 'Entita connection. Hromadné odpojení přes příkaz connection.removeAll s prázdným objektem parametrů zachová chráněné větve; connection.removeFromPanelDevice odpojí prvky jen z jednoho přístroje.',
      },
      planControl: { mcp: ['preview_edit'], note: 'Entita controlLink.' },
      planTraveller: { mcp: ['preview_edit'], note: 'Entita controlLink.' },
    },
  },
  {
    name: 'Automatický návrh zapojení',
    files: ['editor/ProposalPanel.tsx', 'editor/ProtectionDefaultsForm.tsx'],
    tools: ['list_circuits', 'preview_circuits', 'preview_wiring', 'preview_room_templates'],
    commands: ['project.setInstallMode', 'project.setProtectionDefaults'],
    automation: {
      proposeWiring: { mcp: ['preview_circuits'] },
    },
  },
  {
    name: 'Nastavení elektro a kabelová tabulka',
    files: [
      'editor/CablesView.tsx',
      'editor/CableTable.tsx',
      'editor/CircuitsView.tsx',
      'editor/CableFacts.tsx',
      'editor/CableExport.tsx',
      'editor/CableSizing.tsx',
      'editor/CableRemedy.tsx',
      'editor/CableSection.tsx',
      'editor/CableEntry.tsx',
      'editor/BendHandles.tsx',
    ],
    tools: [
      'list_cables',
      'list_circuits',
      'cable_sizing',
      'preview_cable_remedy',
      'preview_routing',
    ],
    automation: {
      proposeCableRemedy: {
        mcp: ['preview_cable_remedy'],
        note: 'Jedna možnost pro všechny nebo vyjmenované obvody, různé volby po částech.',
      },
    },
    commands: ['cable.', 'project.setCableReserves', 'project.setCableSizing'],
    outputs: {
      'editor/CableExport.tsx': [{ what: 'kabelová tabulka XLSX', way: { mcp: ['list_cables'] } }],
    },
  },
  {
    name: 'Kabelové trasy',
    files: [
      'editor/AutoRoutePanel.tsx',
      'editor/AutoRouteLayer.tsx',
      'editor/RouteLayer.tsx',
      'editor/RouteShapes.tsx',
      'editor/RouteProperties.tsx',
      'editor/InstallationBands.tsx',
    ],
    tools: ['list_routes', 'preview_route_network', 'preview_routing'],
    ribbon: ['guide.route'],
    commands: ['route.', 'project.setAutoRoute', 'project.setRoutingWeight'],
    automation: {
      proposeRoutes: {
        mcp: ['preview_route_network'],
        note: 'Automatický návrh: preview_route_network pro zapojení a trasy, routesOnly pouze trasy, preview_wiring pouze zapojení. Geometrie, ohyby a meze Ethernetu přes list_cables, průřez přes cable_sizing. Strategie přes project.setAutoRoute, váhy přes project.setRoutingWeight (auto.reuse.bend apod.), nákupní délka v list_cables. Reset přes preview_edit příkaz route.removeUnlocked (automaticOnly), celou trasu zamkne dávka route.setEdgeLocked. Zásuvky podle místností, podlahou přednostně otvory. Volitelně manualSocketCircuit pro pořadí v ruční větvi.',
      },
    },
  },
  {
    name: 'Bilance příkonů a fází',
    files: ['editor/LoadBalance.tsx'],
    tools: ['load_balance', 'preview_phase_balance'],
    commands: ['project.setLoads', 'panel.setDemandFactor'],
    automation: {
      proposePhaseBalance: { mcp: ['preview_phase_balance'] },
    },
  },
  {
    name: 'Ochrany a podmínky odpojení',
    files: ['editor/Protection.tsx'],
    tools: ['protection_report'],
    commands: ['project.setProtection'],
  },
  {
    name: 'Rozvaděč',
    files: [
      'editor/PanelView.tsx',
      'editor/PanelPalette.tsx',
      'editor/PanelCard.tsx',
      'editor/PanelPlace.tsx',
      'editor/PanelDiagram.tsx',
      'editor/PanelProperties.tsx',
      'editor/ProductField.tsx',
      'editor/ProductPicker.tsx',
      'editor/ProductPickerButton.tsx',
      'editor/ProductChange.tsx',
      'editor/DeviceProduct.tsx',
      'editor/PanelAccessories.tsx',
      'editor/PanelCheck.tsx',
      'editor/Panel3D.tsx',
      'editor/BlindGroups.tsx',
      'export/panel-docs.ts',
      'export/dossier.ts',
      'export/panel-drawing.ts',
      'export/panel-glb.ts',
    ],
    tools: [
      'list_circuits',
      'export_document',
      'preview_add_din',
      'preview_wiring',
      'panel_overview',
      'panel_check',
    ],
    commands: [
      'panel.acceptReview',
      'panel.create',
      'panel.enclosure',
      'panel.feed',
      'panel.layout',
      'panel.remove',
      'panel.setAccessory',
      'panel.update',
      'panelDevice.',
    ],
    ribbon: ['home.panelExport'],
    automation: {
      planTree: { mcp: ['preview_edit'], note: 'Příkaz panel.layout.' },
    },
    outputs: {
      'export/panel-docs.ts': [
        { what: 'tabulka obvodů XLSX', way: { mcp: ['list_circuits'] } },
        { what: 'dokumentace rozvaděče SVG', way: DOCUMENT },
        { what: 'dokumentace rozvaděče PDF', way: DOCUMENT },
      ],
      'export/panel-drawing.ts': [
        { what: 'schéma SVG', way: DOCUMENT },
        { what: 'schéma PDF', way: DOCUMENT },
      ],
      'export/panel-glb.ts': [{ what: 'model rozvaděče GLB', way: DOCUMENT }],
    },
  },
  {
    name: 'Prvky z výkresu DXF',
    files: [
      'import/DxfDevicesDialog.tsx',
      'import/DxfParts.tsx',
      'import/PlanCanvas.tsx',
      'import/dxfCircuits.ts',
      'import/blockPrefs.ts',
    ],
    tools: ['list_devices', 'preview_add_devices'],
    commands: [],
    automation: {
      planDrawingDevices: { except: LOCAL_FILE },
    },
    inputs: {
      'import/DxfDevicesDialog.tsx': [
        { what: 'výkres DXF', way: { except: LOCAL_FILE } },
        { what: 'seznam svítidel', way: { except: LOCAL_FILE } },
      ],
    },
  },
  {
    name: 'Import rozvaděče a popisů obvodů',
    files: ['import/PanelImportDialog.tsx', 'import/LabelsImportDialog.tsx'],
    tools: ['list_circuits', 'read_project_section'],
    commands: ['panel.import', 'circuitLabels.'],
    automation: {
      planPanelImport: { except: LOCAL_FILE },
      planCircuitLabels: { except: LOCAL_FILE },
    },
    inputs: {
      'import/PanelImportDialog.tsx': [{ what: 'schéma rozvaděče', way: { except: LOCAL_FILE } }],
      'import/LabelsImportDialog.tsx': [
        { what: 'výkres s popisy obvodů', way: { except: LOCAL_FILE } },
      ],
    },
  },
  {
    name: 'KNX, adresy a šablony místností',
    files: [
      'editor/KnxView.tsx',
      'editor/KnxMembers.tsx',
      'editor/KnxKeys.tsx',
      'editor/KnxExports.tsx',
      'editor/KnxPlanDialog.tsx',
      'editor/KnxSchemeEditor.tsx',
    ],
    tools: [
      'list_knx',
      'knx_participants',
      'list_room_templates',
      'preview_room_templates',
      'ets_csv',
      'export_ets',
    ],
    commands: [
      'busLine.',
      'busMember.',
      'groupAddress.',
      'project.setGroupAddressScheme',
      'project.setKnxScheme',
    ],
    automation: { planKnx: { mcp: ['preview_room_templates'] } },
    outputs: {
      'editor/KnxExports.tsx': [{ what: 'adresy pro ETS CSV a XML', way: { mcp: ['ets_csv'] } }],
    },
  },
  {
    name: 'Centrální funkce, scény a časování KNX',
    files: ['editor/KnxFunctions.tsx'],
    tools: ['knx_functions', 'preview_edit'],
    commands: ['knxFunction.set', 'knxFunction.remove'],
  },
  {
    name: 'Simulace ovládání KNX',
    files: ['editor/KnxSimulation.tsx'],
    tools: ['simulate_knx'],
  },
  {
    name: 'Seznam ručního nastavení v ETS',
    files: ['editor/KnxHandover.tsx'],
    tools: ['ets_handover'],
    outputs: {
      'editor/KnxHandover.tsx': [{ what: 'seznam CSV', way: { mcp: ['ets_handover'] } }],
    },
  },
  {
    name: 'Porovnání s projektem ETS',
    files: ['editor/KnxEtsImport.tsx'],
    tools: ['list_knx'],
    commands: ['knx.sync.apply'],
    automation: { diffKnxproj: { except: LOCAL_FILE } },
    inputs: { 'editor/KnxEtsImport.tsx': [{ what: '.knxproj', way: { except: LOCAL_FILE } }] },
  },
  {
    name: 'Ověření výrobku KNX z databáze ETS',
    files: ['editor/KnxProductCheck.tsx'],
    tools: ['list_knx'],
    inputs: {
      'editor/KnxProductCheck.tsx': [{ what: '.knxprod', way: { except: LOCAL_FILE } }],
    },
  },
  {
    name: 'Osvětlení a LED pásky',
    files: [
      'editor/Lighting.tsx',
      'editor/LightingButton.tsx',
      'editor/LightGroup.tsx',
      'editor/LightModelPanel.tsx',
      'editor/LightScenes.tsx',
      'editor/StripForm.tsx',
      'editor/StripSwap.tsx',
      'editor/LedSection.tsx',
      'editor/StripRun.tsx',
      'editor/LedChannels.tsx',
      'editor/LedFuse.tsx',
      'editor/DcBars.tsx',
    ],
    tools: [
      'simulate_lighting',
      'preview_light_group',
      'power_report',
      'read_strip_product',
      'preview_strip_type',
      'preview_strip_swap',
      'preview_replace_product',
    ],
    commands: [
      'project.setLedMaxDrop',
      'project.setStripSpec',
      'photometry.save',
      'photometry.remove',
    ],
    inputs: { 'editor/LightModelPanel.tsx': [{ what: '.ies,.ldt', way: { except: LOCAL_FILE } }] },
    automation: {
      planStripLinks: { mcp: ['preview_light_group'] },
      planStripSwap: { mcp: ['preview_strip_swap'] },
      planDeviceSwap: { mcp: ['preview_replace_product'] },
    },
  },
  {
    name: 'Racky a datová síť',
    files: [
      'editor/RackView.tsx',
      'editor/RackSettings.tsx',
      'editor/RackFront.tsx',
      'editor/RackPorts.tsx',
      'editor/LvConnect.tsx',
      'editor/PortMap.tsx',
      'editor/NetworkEndpoints.tsx',
      'editor/NetworkLinks.tsx',
      'editor/RackCheck.tsx',
      'editor/VlanPlan.tsx',
      'editor/WifiCoverage.tsx',
      'export/rack-docs.ts',
    ],
    outputs: {
      'export/rack-docs.ts': [{ what: 'patch list XLSX', way: { mcp: ['patch_list'] } }],
    },
    tools: [
      'list_racks',
      'list_rack_models',
      'list_ports',
      'list_network',
      'network_bom',
      'poe_report',
      'validate_network',
      'preview_add_rack_device',
      'preview_add_switch',
      'preview_switch_port',
      'preview_rack_size',
      'preview_cabling',
      'preview_port_link',
      'preview_rack_link',
      'network_topology',
      'network_plan',
      'wifi_coverage',
      'rack_check',
      'patch_list',
      'export_document',
    ],
    commands: [
      'rack.',
      'rackDevice.',
      'portLink.',
      'rackLink.',
      'vlan.',
      'netAddress.',
      'lowVoltage.',
    ],
    automation: { proposeCabling: { mcp: ['preview_cabling'] } },
  },
  {
    name: 'Vzduchotechnika, voda, kanalizace a závlaha',
    files: [
      'editor/ServicesDialog.tsx',
      'editor/PipeSizing.tsx',
      'editor/PipeRoutes.tsx',
      'editor/UnitLayer.tsx',
      'editor/UnitProperties.tsx',
      'serviceText.ts',
    ],
    tools: ['service_check', 'preview_pipes', 'bill_of_materials'],
    commands: ['unit.', 'project.setServices'],
    ribbon: ['services.open'],
    automation: { proposePipes: { mcp: ['preview_pipes'] } },
  },
  {
    name: 'Potrubí ze skutečných dílů',
    files: [
      'editor/Pipework.tsx',
      'editor/PipeworkMap.tsx',
      'editor/PipeBuild.tsx',
      'editor/PipeFindings.tsx',
      'editor/PipePartForm.tsx',
      'editor/PipeProducts.tsx',
      'editor/PipeTarget.tsx',
      'editor/Radon.tsx',
      'editor/RadonRecords.tsx',
    ],
    tools: ['service_check', 'foundation_check', 'bill_of_materials', 'export_document'],
    commands: ['pipework.', 'radon.'],
    automation: {
      proposePipeFill: {
        mcp: ['service_check'],
        note: 'pipes.fill navrhne díly k cíli. pipes.split vrátí pro pokračování za kolenem pipework.addParts s replaceEdges, jinak pipework.layRun.',
      },
    },
  },
  {
    name: 'Základy',
    files: [
      'editor/FoundationPanel.tsx',
      'editor/FoundationWorkspace.tsx',
      'editor/FoundationTrace.tsx',
      'editor/FoundationMap.tsx',
      'editor/FoundationRuns.tsx',
      'editor/FoundationSlab.tsx',
      'editor/FoundationOrders.tsx',
      'editor/FoundationDig.tsx',
      'editor/FoundationPlaces.tsx',
      'editor/FoundationMesh.tsx',
      'editor/FoundationMeshMap.tsx',
      'editor/FoundationBlocks.tsx',
      'editor/FoundationBlocksMap.tsx',
      'editor/FoundationLaying.tsx',
      'editor/FoundationFill.tsx',
      'editor/FoundationRebar.tsx',
      'editor/FoundationReport.tsx',
      'editor/FoundationSheets.tsx',
      'editor/FoundationRebarMap.tsx',
      'export/foundation-xlsx.ts',
      'export/foundation-sheets.ts',
    ],
    outputs: {
      'editor/FoundationReport.tsx': [{ what: 'nákupní sešit XLSX', way: DOCUMENT }],
      'export/foundation-sheets.ts': [{ what: 'montážní listy PDF', way: DOCUMENT }],
    },
    tools: [
      'export_document',
      'foundation_check',
      'bill_of_materials',
      'space_check',
      'service_check',
      'earthing_check',
    ],
    commands: ['foundation.'],
    automation: {
      proposeLayer: {
        mcp: ['foundation_check'],
        note: 'Pokládka sítě: layMesh = ID vrstvy, vybranou variantu uloží foundation.saveMesh.',
      },
    },
  },
  {
    name: 'Střecha',
    files: ['editor/RoofDialog.tsx'],
    tools: ['roof_check', 'bill_of_materials', 'cost_report'],
    commands: ['roof.'],
    ribbon: ['roof.title'],
  },
  {
    name: 'Skladby konstrukcí',
    files: [
      'editor/ConstructionDialog.tsx',
      'editor/ConstructionDrawing.tsx',
      'editor/layer-looks.tsx',
    ],
    tools: ['construction_check', 'bill_of_materials'],
    commands: ['construction.'],
    ribbon: ['construction.title'],
  },
  {
    name: 'Schody',
    files: ['editor/StairsDialog.tsx', 'editor/StairLayer.tsx'],
    tools: ['stair_check', 'bill_of_materials', 'cost_report'],
    commands: ['stair.'],
    ribbon: ['stairs.title'],
  },
  {
    name: 'Dokončovací práce',
    files: ['editor/FinishDialog.tsx', 'finishText.ts'],
    tools: ['finish_check', 'bill_of_materials', 'cost_report'],
    commands: ['finish.set'],
    ribbon: ['finish.title'],
    outputs: {
      'editor/FinishDialog.tsx': [{ what: 'povrchy XLSX', way: { mcp: ['finish_check'] } }],
    },
  },
  {
    name: 'Tepelné ztráty a vytápění',
    files: [
      'editor/HeatDialog.tsx',
      'editor/HeatAssembly.tsx',
      'editor/RadiatorPanel.tsx',
      'editor/HeatSourcePanel.tsx',
      'editor/EditTable.tsx',
      'editor/heatText.ts',
    ],
    tools: ['heat_check', 'bill_of_materials'],
    commands: ['project.setHeat', 'heat.setRoom'],
    ribbon: ['heat.title'],
    automation: {
      proposeFloorHeating: { mcp: ['heat_check'] },
      proposeRadiators: { mcp: ['heat_check'] },
    },
  },
  {
    name: 'Fotovoltaika, baterie a řízení spotřeby',
    // energy_check poskytuje polohové vazby i nepřiřazené výjimky panelů.
    files: ['editor/EnergyDialog.tsx', 'editor/PvSections.tsx', 'editor/HourlyField.tsx'],
    tools: ['energy_check'],
    commands: ['project.setEnergy'],
    ribbon: ['energy.open'],
  },
  {
    name: 'Uzemnění, hromosvod a pospojování',
    files: [
      'editor/EarthingPanel.tsx',
      'editor/EarthingJoints.tsx',
      'editor/EarthingCut.tsx',
      'editor/EarthingCutMap.tsx',
      'editor/EarthingLeads.tsx',
      'editor/ClampDetail.tsx',
      'editor/EarthRules.tsx',
    ],
    tools: ['earthing_check', 'space_check', 'bill_of_materials'],
    commands: ['project.setEarthing', 'earthing.'],
    automation: {
      proposeEarthCut: {
        mcp: ['earthing_check'],
        note: 'Dělení vodiče: layCut = označení vodiče, variantu uloží earthing.applyCut.',
      },
    },
    ribbon: ['earthing.open'],
  },
  {
    name: 'Vizualizace, materiály a slunce',
    files: [
      'editor/Visual3D.tsx',
      'editor/VisualPanel.tsx',
      'editor/VisualViews.tsx',
      'editor/SunPanel.tsx',
      'editor/visual-three.ts',
      'editor/visual-state.ts',
      'editor/visual-layers.tsx',
    ],
    tools: ['visual_check', 'preview_edit'],
    commands: ['visual.'],
    outputs: {
      'editor/VisualViews.tsx': [
        {
          what: 'snímek PNG',
          way: {
            gap: 'Obraz kreslí grafická karta v prohlížeči. Klient dostane kameru, slunce, materiály a revizi z visual_check.',
          },
        },
      ],
    },
    inputs: {
      'editor/VisualPanel.tsx': [{ what: 'obrázek vzorku', way: { except: LOCAL_FILE } }],
    },
  },
  {
    name: 'Umělé světlo a ovládání domu ve 3D',
    files: [
      'editor/VisualLights.tsx',
      'editor/VisualControl.tsx',
      'editor/useTwinLight.ts',
      'editor/sim-state.ts',
      'editor/lux-scale.ts',
      'compute/light.worker.ts',
    ],
    tools: ['simulate_lighting', 'simulate_knx'],
  },
  {
    name: 'Procházka stavbou',
    files: ['editor/WalkPanel.tsx', 'editor/walk-input.ts'],
    tools: ['walk_check'],
  },
  {
    name: 'Skryté rozvody ve 3D',
    files: ['editor/HiddenPanel.tsx'],
    tools: ['hidden_lines'],
  },
  {
    name: 'Stavba v čase',
    files: ['editor/BuildPanel.tsx', 'editor/BuildPlanDialog.tsx'],
    tools: ['build_timeline', 'preview_edit'],
    commands: ['build.'],
  },
  {
    name: 'Výměna stavby přes IFC',
    files: [
      'editor/IfcDialog.tsx',
      'editor/IfcExport.tsx',
      'editor/IfcModelPanel.tsx',
      'editor/IfcModelMesh.tsx',
      'import/ifc-mesh.ts',
      'import/ifc.worker.ts',
    ],
    tools: ['ifc_check', 'export_document'],
    commands: ['building.merge', 'ifcModel.'],
    automation: { diffBuilding: { mcp: ['ifc_check'] } },
    inputs: {
      'editor/IfcDialog.tsx': [
        { what: '.ifc', way: { mcp: ['ifc_check'], note: 'Klient pošle text souboru.' } },
      ],
    },
    outputs: {
      'editor/IfcExport.tsx': [
        { what: 'stavba IFC4', way: { mcp: ['export_document'], note: 'Stejný soubor.' } },
      ],
    },
  },
  {
    name: 'Předání modelu domu',
    files: ['editor/HandoverDialog.tsx', 'editor/HandoverButton.tsx', 'export/house-model.ts'],
    tools: ['export_document'],
    outputs: {
      'editor/HandoverDialog.tsx': [
        {
          what: 'IFC, GLB a balíček pro Blender',
          way: { mcp: ['export_document'], note: 'Dokument building, formáty ifc, glb a zip.' },
        },
      ],
    },
  },
  {
    name: 'Kvalitní obrázek domu',
    files: [
      'editor/QualityImage.tsx',
      'export/quality-image.ts',
      'compute/image-job.ts',
      'compute/image.worker.ts',
    ],
    tools: ['export_document', 'visual_check'],
    outputs: {
      'editor/QualityImage.tsx': [
        {
          what: 'PNG spočítaný po paprscích',
          way: { mcp: ['export_document'], note: 'Dokument image, kamera z uloženého pohledu.' },
        },
      ],
    },
  },
  {
    name: 'Prezentace domu',
    files: [
      'editor/PresentationDialog.tsx',
      'export/clip.ts',
      'export/clip-stage.ts',
      'compute/clip-job.ts',
      'compute/presentation.worker.ts',
    ],
    tools: ['presentation', 'preview_edit'],
    outputs: {
      'editor/PresentationDialog.tsx': [
        {
          what: 'Video MP4 a snímky v ZIP',
          way: {
            gap: 'Video kreslí grafická karta a kodér prohlížeče a do zprávy MCP se nevejde. Klient dostane každý snímek jako kameru, čas, světla a kresbu SVG z nástroje presentation.',
          },
        },
      ],
    },
  },
  {
    name: 'Zabezpečení (EZS)',
    files: ['editor/AlarmView.tsx', 'editor/AlarmCheck.tsx'],
    tools: ['alarm_system', 'alarm_check', 'preview_alarm'],
    commands: ['alarmUnit.', 'alarmPartition.', 'alarmZone.', 'alarmLink.'],
    automation: { proposeAlarm: { mcp: ['preview_alarm'] } },
  },
  {
    name: 'Kontroly a normy',
    files: [
      'editor/FindingsPanel.tsx',
      'editor/QuickChecks.tsx',
      'editor/ComplianceView.tsx',
      'editor/HelpPanel.tsx',
    ],
    tools: ['validate_project', 'validate_network'],
  },
  {
    name: 'Materiál a rozpočet',
    files: [
      'editor/RoomBudget.tsx',
      'editor/RoomBudgetButton.tsx',
      'editor/AreaWindows.tsx',
      'budgetView.ts',
      'editor/PriceImport.tsx',
      'priceFile.ts',
      'editor/CostViews.tsx',
      'editor/OfferViews.tsx',
      'editor/StatusViews.tsx',
    ],
    tools: [
      'bill_of_materials',
      'cost_report',
      'compare_offers',
      'procurement_report',
      'preview_item_status',
    ],
    commands: ['project.materialPrice', 'price.', 'cost.', 'offer.', 'procurement.set'],
    inputs: {
      'editor/PriceImport.tsx': [{ what: 'ceník XLSX nebo CSV', way: { except: LOCAL_FILE } }],
    },
    ribbon: ['setup.backup'],
    outputs: {
      'budgetView.ts': [
        { what: 'rozpočet XLSX', way: { mcp: ['bill_of_materials', 'cost_report'] } },
        { what: 'podklad k ocenění XLSX', way: { mcp: ['bill_of_materials'] } },
      ],
      'editor/RoomBudget.tsx': [{ what: 'tisk rozpočtu', way: { mcp: ['bill_of_materials'] } }],
    },
  },
  {
    name: 'Výkres podlaží',
    files: ['export/FloorDrawingDialog.tsx', 'export/floor-drawing.ts'],
    tools: ['render_plan', 'export_document'],
    ribbon: ['setup.drawing'],
    outputs: {
      'export/floor-drawing.ts': [
        { what: 'výkres SVG', way: DOCUMENT },
        { what: 'výkres PDF', way: DOCUMENT },
        { what: 'výkres DXF', way: DOCUMENT },
      ],
    },
  },
  {
    name: 'Stavební deník a faktury',
    files: [
      'editor/SiteDiary.tsx',
      'export/diary-pdf.ts',
      'editor/DiaryForm.tsx',
      'editor/DiaryPhoto.tsx',
      'editor/diaryRows.tsx',
      'editor/SiteCard.tsx',
      'editor/attempt.ts',
      'editor/DiaryPhotos.tsx',
      'editor/Inspections.tsx',
      'editor/SiteCosts.tsx',
      'editor/SiteOverview.tsx',
      'editor/SiteLabels.tsx',
      'editor/DiaryWeather.tsx',
      'weather.ts',
      'editor/SiteMap.tsx',
      'cuzk.ts',
      'siteLabels.ts',
      'editor/SiteStages.tsx',
      'editor/Timeline.tsx',
      'editor/TaskTree.tsx',
      'editor/TaskBoard.tsx',
      'editor/Tenders.tsx',
      'editor/Contracts.tsx',
      'editor/Contacts.tsx',
      'editor/Defects.tsx',
      'export/defects-pdf.ts',
      'editor/HouseCare.tsx',
      'export/house-pdf.ts',
      'editor/Handover.tsx',
      'export/handover-pdf.ts',
      'editor/siteForm.tsx',
      'editor/SiteMoney.tsx',
      'pdfFile.ts',
      'editor/SiteDocs.tsx',
      'editor/diaryDraft.ts',
      'editor/MiniPlan.tsx',
      'editor/PlaceFields.tsx',
      'editor/Invoices.tsx',
      'editor/InvoicePicker.tsx',
      'editor/InvoiceBudget.tsx',
      'editor/EntryLinks.tsx',
    ],
    tools: ['read_private_section'],
    commands: [
      'project.saveDiaryEntry',
      'site.save',
      'site.saveInspection',
      'site.setCoverConsent',
      'site.removeInspection',
      'site.saveCost',
      'site.removeCost',
      'site.setOwnRate',
      'site.saveStages',
      'site.reschedule',
      'tender.save',
      'tender.remove',
      'tender.saveBid',
      'tender.removeBid',
      'tender.decide',
      'contract.save',
      'contract.remove',
      'contract.saveChange',
      'contract.removeChange',
      'contract.savePayment',
      'contract.removePayment',
      'contact.save',
      'contact.remove',
      'defect.save',
      'defect.remove',
      'care.save',
      'care.remove',
      'meter.save',
      'meter.remove',
      'site.setWeatherStation',
      'project.deleteDiaryEntry',
      'project.saveInvoice',
      'project.deleteInvoice',
    ],
    automation: {
      planShift: { mcp: ['preview_edit'], note: 'Příkaz site.reschedule s prázdným objektem.' },
    },
    outputs: {
      'editor/SiteLabels.tsx': [
        {
          what: 'štítky s QR kódem PDF',
          way: { except: 'Tiskne je uživatel, adresa štítku je z jeho prohlížeče.' },
        },
      ],
      'export/diary-pdf.ts': [
        {
          what: 'deník PDF',
          way: { except: 'Obsahuje osobní údaje a fotografie. Stahuje ho uživatel.' },
        },
      ],
      'export/handover-pdf.ts': [
        {
          what: 'předávací protokol PDF',
          way: { except: 'Obsahuje osobní údaje a cenu smlouvy. Stahuje ho uživatel.' },
        },
      ],
      'editor/HouseCare.tsx': [
        {
          what: 'kalendář údržby ICS',
          way: { except: 'Obsahuje osobní údaje. Stahuje ho uživatel.' },
        },
      ],
      'export/house-pdf.ts': [
        {
          what: 'kniha domu PDF',
          way: { except: 'Obsahuje osobní údaje. Stahuje ji uživatel.' },
        },
      ],
      'export/defects-pdf.ts': [
        {
          what: 'soupis vad PDF',
          way: { except: 'Obsahuje osobní údaje a fotografie. Stahuje ho uživatel.' },
        },
      ],
      'editor/SiteDiary.tsx': [
        { what: 'příloha faktury', way: { except: 'Přílohy MCP nikdy nevydá.' } },
      ],
      'editor/Tenders.tsx': [
        { what: 'příloha nabídky', way: { except: 'Přílohy MCP nikdy nevydá.' } },
      ],
      'editor/Contracts.tsx': [
        { what: 'příloha smlouvy', way: { except: 'Přílohy MCP nikdy nevydá.' } },
      ],
      'editor/Invoices.tsx': [
        { what: 'příloha faktury', way: { except: 'Přílohy MCP nikdy nevydá.' } },
      ],
    },
    inputs: {
      'editor/DiaryForm.tsx': [{ what: 'fotografie', way: { except: LOCAL_FILE } }],
      'editor/Defects.tsx': [{ what: 'fotografie', way: { except: LOCAL_FILE } }],
      'editor/Invoices.tsx': [{ what: 'faktura PDF', way: { except: LOCAL_FILE } }],
      'editor/siteForm.tsx': [{ what: 'nabídka nebo smlouva PDF', way: { except: LOCAL_FILE } }],
    },
  },
  {
    name: 'Odkazy MCP a schvalování',
    files: ['LiveMcp.tsx', 'McpParts.tsx'],
    tools: [
      'preview_edit',
      'compare_alternatives',
      'list_proposals',
      'proposal_status',
      'withdraw_proposal',
      'undo_proposal',
      'gui_state',
      'preview_gui',
    ],
    outputs: {
      'Ribbon.tsx': [
        {
          what: 'místní server MCP',
          way: { except: 'Program pro počítač uživatele. Stahuje a spouští ho uživatel.' },
        },
      ],
    },
  },
  {
    name: 'Hlášení chyby',
    files: ['BugReport.tsx'],
    tools: [],
    except: 'Hlášení odesílá data mimo aplikaci, proto ho posílá jen uživatel.',
    outputs: {
      'BugReport.tsx': [
        {
          what: 'snímek obrazovky PNG',
          way: { except: 'Patří k hlášení, které posílá jen uživatel.' },
        },
      ],
    },
  },
];

/** Co jde v aplikaci, ale přes MCP záměrně ne, bez ohledu na scénář. */
export const reserved = [
  'Schválení a odmítnutí návrhu',
  'Odemčení položek',
  'Smazání projektu a záloh',
  'Klíče, odkazy a oprávnění MCP',
  'Výběr souborů z počítače',
];

/** Soubory .tsx bez vlastního scénáře. */
export const support: Record<string, string> = {
  'main.tsx': 'start aplikace',
  'App.tsx': 'rozložení a klávesové zkratky',
  'SidePanel.tsx': 'šířka a sbalení panelů, platí jen v tomto prohlížeči',
  'HomePage.tsx': 'rozcestník importů, exportů a nastavení, akce patří k jednotlivým scénářům',
  'Ribbon.tsx': 'nabídka, tlačítka hlídá pole ribbon',
  'editor/Editor.tsx': 'plátno, spouští příkazy ostatních scénářů',
  'editor/Panels.tsx': 'vlastnosti výběru, spouští příkazy ostatních scénářů',
  'editor/SecondaryView.tsx': 'přepínání pohledů',
  'editor/LeaveProposal.tsx': 'dotaz při odchodu od nepoužitého návrhu',
  'editor/LazyPart.tsx': 'načítání dialogů až při otevření',
  'navigate.ts': 'přechod z výběru do modulu a zpět, projekt nemění',
  'editor/Related.tsx': 'odkazy z výběru do modulů a návrat do výkresu',
  'editor/SelectionCard.tsx': 'společné záhlaví a oddíly vlastností výběru',
  'editor/Panel.tsx': 'rám postranního panelu',
  'editor/fields.tsx': 'vstupní pole',
  'ui/number-field.tsx': 'číselná pole',
  'ui/window.tsx': 'společné okno',
  'ui/side-sheet.tsx': 'společný rám Kontrol a Nápovědy',
  'ui/filter.tsx': 'hledání a filtr seznamů, projekt nemění',
  'ui/controls.tsx': 'společná tlačítka, záložky a zprávy',
  'ui/Logo.tsx': 'značka aplikace',
  'editor/symbols.tsx': 'značky prvků',
  'editor/planShapes.tsx': 'tvary půdorysu bez zbytečného překreslení',
  'editor/VectorSvg.tsx': 'zobrazení vektorového listu',
  'editor/ZoomBox.tsx': 'posun a zvětšení',
};
