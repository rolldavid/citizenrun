# Intermediate CA certificates

Some government servers send only their own certificate and leave out the intermediate
certificate that links it to a root. Browsers fill the gap by downloading the intermediate named
in the certificate's Authority Information Access field; Node does not, and refuses the
connection with `UNABLE_TO_VERIFY_LEAF_SIGNATURE`.

The fetcher offers the public intermediates in this folder to the TLS client alongside Node's
default root certificates (`trust.ts`). They only help it build the chain. Certificate
verification stays on, and a chain is still accepted only when it ends at a root in Node's own
store: an intermediate here is never a trust anchor, and a file here that is self-signed or not a
CA certificate stops the fetcher from starting.

Each file is the issuer's own published certificate, converted from DER to PEM and otherwise
unchanged. The files are PEM text named `.crt`, because the repository ignores `*.pem` as
signing material. `trust.test.ts` checks that every file is listed here with its SHA-256 fingerprint
and is issued by a root in Node's bundled store.

| File                                                 | Subject                                                                    | Issuer                                                                    | SHA-256 fingerprint                                                                               | Valid until | Source (AIA caIssuers)                                                | Needed by        |
| ---------------------------------------------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- | ----------- | --------------------------------------------------------------------- | ---------------- |
| `globalsign-gcc-r46-ov-tls-ca-2025.crt`              | CN=GlobalSign GCC R46 OV TLS CA 2025, O=GlobalSign nv-sa, C=BE             | CN=GlobalSign Root R46, O=GlobalSign nv-sa, C=BE                          | `D1:60:E2:DE:4E:56:CB:10:B6:6C:1C:B0:AD:CB:79:CF:93:C7:8D:CD:9D:B3:0C:20:18:22:02:62:C0:40:63:F9` | 2029-06-23  | `http://secure.globalsign.com/cacert/gsgccr46ovtlsca2025.crt`         | ltgov.alaska.gov |
| `go-daddy-secure-ca-g2.crt`                          | CN=Go Daddy Secure Certificate Authority - G2, O=GoDaddy.com, Inc., C=US   | CN=Go Daddy Root Certificate Authority - G2, O=GoDaddy.com, Inc., C=US    | `97:3A:41:27:6F:FD:01:E0:27:A2:AA:D4:9E:34:C3:78:46:D3:E9:76:FF:6A:62:0B:67:12:E3:38:32:04:1A:A6` | 2031-05-03  | `https://certs.godaddy.com/repository/gdig2.crt`                      | www.cga.ct.gov   |
| `sectigo-public-server-authentication-ca-ov-r40.crt` | CN=Sectigo Public Server Authentication CA OV R40, O=Sectigo Limited, C=GB | CN=Sectigo Public Server Authentication Root R46, O=Sectigo Limited, C=GB | `8E:B2:F1:7D:66:89:41:C3:9A:7F:CA:0C:EE:12:7A:E0:EB:AF:44:46:10:63:1C:CA:3C:D1:9E:AB:46:C5:82:4A` | 2040-05-13  | `http://crt.sectigo.com/SectigoPublicServerAuthenticationCAOVR40.crt` | www.ilga.gov     |

To add one: read the AIA caIssuers URL from the failing host's certificate, download the
intermediate from that URL, convert it with `openssl x509 -inform DER -in <file> -out <name>.crt`,
check that its issuer is a root in Node's store, and add a row here.
