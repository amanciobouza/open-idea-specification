---
ois_version: 0.1.0
version: 1.0.0
license: CC0-1.0
id: https://ideaasaservice.com/ideas/examples/simple-crm
name: Simple CRM
description: Track contacts and sales opportunities.
dependencies:
- id: https://ideaasaservice.com/ideas/examples/address-book
  version: 1.0.0
  alias: contacts
requires:
- contact-management
provides:
- sales-management
bindings:
- requirement: contact-management
  dependency: contacts
  capability: contact-management
---

# Simple CRM

Reuse the address book. Each sales opportunity refers to a contact ID.

## Acceptance criteria
A user can create an opportunity for an existing contact and move it between stages.

## License notice
This example is offered under CC0 1.0: https://creativecommons.org/publicdomain/zero/1.0/
