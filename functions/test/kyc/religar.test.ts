import { describe, expect, it, vi } from "vitest";
const docs = [
  { id: "viejo", data: () => ({ estado: "cancelado", hubspotContactoId: "c1", contacto: { email: "ana@x.mx", telefono: "+52 55 1111 2222" }, creadoEl: { toMillis: () => 3 } }) },
  { id: "nuevo", data: () => ({ estado: "invitado", hubspotContactoId: null, contacto: { email: "Ana@X.mx", telefono: "5511112222" }, creadoEl: { toMillis: () => 2 } }) },
  { id: "otro", data: () => ({ estado: "en_captura", hubspotContactoId: "c9", contacto: { email: "b@x.mx", telefono: "5599998888" }, creadoEl: { toMillis: () => 9 } }) },
];
vi.mock("../../src/kyc/expedientes/repository", () => ({
  expedientes: () => ({ get: async () => ({ docs }) }),
  nombreTienda: () => "Tienda",
}));
import { expedienteVigenteDelContacto } from "../../src/kyc/whatsapp";

describe("conversación ligada a un expediente que ya no existe", () => {
  it("encuentra el expediente vigente del mismo contacto por correo o teléfono, sin los cancelados", async () => {
    expect((await expedienteVigenteDelContacto({ contactoId: "c1", email: "ana@x.mx", telefono: null }))?.id).toBe("nuevo");
    expect((await expedienteVigenteDelContacto({ contactoId: null, email: null, telefono: "+52 1 55 1111 2222" }))?.id).toBe("nuevo");
    expect(await expedienteVigenteDelContacto({ contactoId: "c5", email: "z@x.mx", telefono: null })).toBeNull();
  });
});
