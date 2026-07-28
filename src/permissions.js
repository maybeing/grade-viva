export const permissionCatalog = Object.freeze([
  ['dashboard.view', 'Visualizar painel', 'Visão geral e indicadores', 'Visão geral'],
  ['data.export', 'Exportar dados', 'Exportar os dados da organização', 'Visão geral'],
  ['schedule.view', 'Visualizar grade', 'Consultar a grade semanal', 'Grade e cenários'],
  ['schedule.edit', 'Editar grade', 'Criar, mover, bloquear e excluir aulas', 'Grade e cenários'],
  ['schedule.publish', 'Publicar grade', 'Publicar o rascunho validado', 'Grade e cenários'],
  ['validation.view', 'Visualizar validação', 'Consultar conflitos e alertas', 'Grade e cenários'],
  ['scenarios.view', 'Visualizar cenários', 'Comparar alternativas de reorganização', 'Grade e cenários'],
  ['scenarios.generate', 'Gerar cenários', 'Executar o motor de reorganização', 'Grade e cenários'],
  ['scenarios.apply', 'Aplicar cenários', 'Aplicar uma alternativa ao rascunho', 'Grade e cenários'],
  ['records.view', 'Visualizar cadastros acadêmicos', 'Consultar professores, turmas e disciplinas', 'Cadastros'],
  ['records.manage', 'Gerenciar cadastros acadêmicos', 'Criar, editar e excluir registros acadêmicos', 'Cadastros'],
  ['rooms.view', 'Visualizar salas', 'Consultar ambientes e ocupação', 'Cadastros'],
  ['rooms.manage', 'Gerenciar salas', 'Criar, editar e excluir salas', 'Cadastros'],
  ['unavailability.view', 'Visualizar indisponibilidades', 'Consultar ausências e manutenções', 'Operação'],
  ['unavailability.manage', 'Gerenciar indisponibilidades', 'Registrar e remover indisponibilidades', 'Operação'],
  ['users.manage', 'Gerenciar usuários', 'Criar, editar, ativar e redefinir acessos', 'Administração'],
  ['roles.manage', 'Gerenciar perfis', 'Criar perfis e configurar permissões', 'Administração'],
  ['settings.manage', 'Gerenciar configurações', 'Alterar dados da escola', 'Administração'],
  ['demo.load', 'Carregar demonstração', 'Adicionar dados fictícios somente após confirmação', 'Administração'],
  ['demo.clear', 'Limpar dados acadêmicos', 'Remover cadastros sem apagar usuários', 'Administração']
]);

export const allPermissionCodes = Object.freeze(permissionCatalog.map(([code]) => code));

export const defaultRoles = Object.freeze([
  {
    key: 'admin',
    name: 'Administrador',
    description: 'Acesso completo ao ambiente, usuários, perfis e configurações.',
    permissions: [...allPermissionCodes]
  },
  {
    key: 'coordinator',
    name: 'Coordenação',
    description: 'Planeja, reorganiza, valida e publica a grade escolar.',
    permissions: [
      'dashboard.view', 'data.export', 'schedule.view', 'schedule.edit', 'schedule.publish',
      'validation.view', 'scenarios.view', 'scenarios.generate', 'scenarios.apply',
      'records.view', 'records.manage', 'rooms.view', 'rooms.manage',
      'unavailability.view', 'unavailability.manage'
    ]
  },
  {
    key: 'operator',
    name: 'Secretaria / Operação',
    description: 'Mantém cadastros operacionais e prepara rascunhos.',
    permissions: [
      'dashboard.view', 'schedule.view', 'schedule.edit', 'validation.view',
      'scenarios.view', 'scenarios.generate', 'scenarios.apply', 'records.view',
      'rooms.view', 'unavailability.view', 'unavailability.manage'
    ]
  },
  {
    key: 'teacher',
    name: 'Professor',
    description: 'Consulta a grade, salas e indisponibilidades.',
    permissions: ['dashboard.view', 'schedule.view', 'rooms.view', 'unavailability.view']
  },
  {
    key: 'viewer',
    name: 'Somente leitura',
    description: 'Consulta a grade e a validação sem realizar alterações.',
    permissions: ['dashboard.view', 'schedule.view', 'rooms.view', 'validation.view']
  }
]);
