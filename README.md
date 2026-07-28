# Grade Viva — MVP Full Stack

Aplicação funcional para planejamento, validação e reorganização editável de grades escolares.

Esta versão substitui a persistência em `localStorage` por uma arquitetura real com:

- API HTTP;
- banco de dados SQLite;
- migrations automáticas;
- autenticação segura;
- access token JWT;
- refresh token revogável;
- perfis e permissões verificados no servidor;
- auditoria das ações;
- dados acadêmicos persistidos;
- ambiente vazio por padrão;
- demonstração carregada somente mediante confirmação.

## Execução rápida no Windows

### Requisito

- Node.js 22.5.0 ou superior.

### Passos

1. Extraia o ZIP.
2. Execute `iniciar_grade_viva.bat`.
3. O navegador será aberto somente depois que a API confirmar que está funcionando.
4. O endereço padrão é `http://127.0.0.1:3333`. Caso a porta esteja ocupada, o inicializador selecionará automaticamente uma porta próxima e mostrará o endereço correto na tela.
5. No primeiro acesso, crie a escola e o usuário administrador.
6. Siga o onboarding.

O script cria automaticamente:

- um arquivo `.env` com uma chave criptográfica aleatória;
- o diretório `data`;
- o banco `data/grade-viva.sqlite`.

Não existem credenciais padrão.


## Diagnóstico de inicialização

Mantenha a janela do terminal aberta enquanto o sistema estiver sendo usado. Se ela for fechada, a API para e o navegador exibirá `ERR_CONNECTION_REFUSED`.

O inicializador agora:

- valida a versão completa do Node.js;
- exige Node.js 22.5.0 ou superior;
- cria a configuração sem depender do PowerShell;
- verifica se a porta está livre;
- escolhe outra porta caso necessário;
- abre o navegador apenas após a API estar pronta;
- registra falhas em `logs/inicializacao.log`.

Para iniciar sem abrir o navegador, execute `iniciar_grade_viva_sem_abrir_navegador.bat`.

## Execução manual

```bash
npm start
```

Em desenvolvimento:

```bash
npm run dev
```

## Testes automatizados

```bash
npm test
```

Os testes cobrem:

- primeiro acesso;
- senha armazenada como hash;
- login;
- refresh token;
- bloqueio de endpoints por permissão;
- ambiente acadêmico vazio por padrão;
- carregamento explícito da demonstração;
- validação;
- geração e aplicação de cenários;
- publicação de grade válida.

## Docker

Crie um arquivo `.env` com uma chave forte:

```env
JWT_SECRET=uma-chave-aleatoria-com-pelo-menos-32-caracteres
```

Depois execute:

```bash
docker compose up --build
```

## Estrutura

```text
Grade_Viva_FullStack/
├── public/
│   ├── index.html
│   ├── app.js
│   └── styles.css
├── src/
│   ├── config.js
│   ├── db.js
│   ├── optimizer.js
│   ├── permissions.js
│   ├── security.js
│   └── server.js
├── tests/
│   └── app.test.js
├── data/
├── Dockerfile
├── docker-compose.yml
├── iniciar_grade_viva.bat
├── iniciar_grade_viva.sh
└── package.json
```

## Segurança implementada

### Senhas

- Hash com `scrypt` e salt aleatório individual.
- A API nunca devolve hash ou salt.
- Redefinição de senha revoga as sessões existentes.
- Política mínima: 8 caracteres, maiúscula, minúscula e número.

### Sessão

- Access token JWT assinado com HMAC SHA-256.
- Duração padrão: 15 minutos.
- Refresh token aleatório armazenado no banco somente como SHA-256.
- Refresh token enviado em cookie `HttpOnly` e `SameSite=Strict`.
- Rotação do refresh token a cada renovação.
- Logout, redefinição de senha e desativação revogam tokens.

### Autorização

As permissões são verificadas pela API, e não apenas escondidas na interface.

Perfis padrão:

- Administrador;
- Coordenação;
- Secretaria / Operação;
- Professor;
- Somente leitura.

Também é possível criar perfis personalizados.

### Proteções adicionais

- SQL parametrizado;
- chaves estrangeiras;
- isolamento dos dados por organização;
- limite de tamanho do corpo da requisição;
- rate limit para tentativas de login;
- Content Security Policy;
- proteção contra iframe;
- `nosniff`;
- auditoria de ações administrativas e operacionais.

## Banco de dados

O SQLite é um banco de dados relacional real e é adequado para o MVP e a demonstração local. O arquivo fica em:

```text
data/grade-viva.sqlite
```

Tabelas principais:

- `organizations`;
- `users`;
- `roles`;
- `permissions`;
- `role_permissions`;
- `refresh_tokens`;
- `teachers`;
- `classes`;
- `subjects`;
- `rooms`;
- `lessons`;
- `unavailability`;
- `audit_logs`.

## Funcionalidades

- Primeiro acesso e criação segura do administrador;
- login, logout e renovação de sessão;
- onboarding;
- usuários;
- perfis e permissões;
- professores, turmas e disciplinas;
- salas, capacidade e recursos;
- grade semanal;
- drag-and-drop de aulas;
- bloqueio de decisões humanas;
- indisponibilidade de sala ou professor;
- validação de conflitos;
- três cenários de reorganização;
- aplicação como rascunho;
- publicação controlada;
- exportação de dados sem credenciais;
- auditoria.

## Dados demonstrativos

O sistema inicia sem dados acadêmicos.

Somente um usuário com a permissão `demo.load` pode acessar:

```text
Configurações → Carregar demonstração
```

A API recusa a demonstração quando já existem dados acadêmicos.

## Limites desta entrega

- O banco utilizado é SQLite, não PostgreSQL ou SQL Server.
- O motor de otimização é heurístico, não um solver matemático completo.
- O MVP representa uma organização e uma semana de cinco horários por dia.
- Não há recuperação de senha por e-mail, MFA ou integração com sistemas externos.
- Para publicação na internet, configure HTTPS e `COOKIE_SECURE=true`.
