#!/usr/bin/env python3
"""Sign a Tizen .wgt package using author.p12 and distributor.p12."""
import argparse
import base64
import hashlib
import os
import zipfile
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding
from cryptography.hazmat.primitives.serialization import pkcs12
from lxml import etree

DS_NS = "http://www.w3.org/2000/09/xmldsig#"
DSP_NS = "http://www.w3.org/2009/xmldsig-properties"
C14N_EXC = "http://www.w3.org/2001/10/xml-exc-c14n#"
C14N_11 = "http://www.w3.org/2006/12/xml-c14n11"
SIG_RSA_SHA512 = "http://www.w3.org/2001/04/xmldsig-more#rsa-sha512"
DIGEST_SHA512 = "http://www.w3.org/2001/04/xmlenc#sha512"
PROFILE_URI = "http://www.w3.org/ns/widgets-digsig#profile"
ROLE_AUTHOR = "http://www.w3.org/ns/widgets-digsig#role-author"
ROLE_DISTRIBUTOR = "http://www.w3.org/ns/widgets-digsig#role-distributor"


def exc_c14n(elem):
    return etree.tostring(elem, method="c14n", exclusive=True)


def c14n11(elem):
    return etree.tostring(elem, method="c14n", exclusive=False)


def b64_sha512(data):
    return base64.b64encode(hashlib.sha512(data).digest()).decode("ascii")


def load_p12(path, password):
    with open(path, "rb") as f:
        key, cert, cas = pkcs12.load_key_and_certificates(f.read(), password)
    certs = [cert] + (list(cas) if cas else [])
    return key, certs


def build_signature(sig_id, role_uri, identifier, file_entries, p12_path, password, extra_certs=None):
    key, certs = load_p12(p12_path, password)
    if extra_certs:
        certs = certs + list(extra_certs)

    nsmap = {None: DS_NS}
    root = etree.Element(f"{{{DS_NS}}}Signature", Id=sig_id, nsmap=nsmap)

    # Build <Object Id="prop"> first so we can digest its exc-c14n form.
    obj = etree.Element(f"{{{DS_NS}}}Object", Id="prop", nsmap={None: DS_NS})
    sig_props = etree.SubElement(
        obj, f"{{{DS_NS}}}SignatureProperties", nsmap={"dsp": DSP_NS}
    )

    p_prof = etree.SubElement(
        sig_props, f"{{{DS_NS}}}SignatureProperty", Id="profile", Target=f"#{sig_id}"
    )
    etree.SubElement(p_prof, f"{{{DSP_NS}}}Profile", URI=PROFILE_URI)

    p_role = etree.SubElement(
        sig_props, f"{{{DS_NS}}}SignatureProperty", Id="role", Target=f"#{sig_id}"
    )
    etree.SubElement(p_role, f"{{{DSP_NS}}}Role", URI=role_uri)

    p_id = etree.SubElement(
        sig_props, f"{{{DS_NS}}}SignatureProperty", Id="identifier", Target=f"#{sig_id}"
    )
    el_id = etree.SubElement(p_id, f"{{{DSP_NS}}}Identifier")
    el_id.text = identifier or ""

    prop_digest = b64_sha512(c14n11(obj))

    signed_info = etree.SubElement(root, f"{{{DS_NS}}}SignedInfo")
    etree.SubElement(signed_info, f"{{{DS_NS}}}CanonicalizationMethod", Algorithm=C14N_EXC)
    etree.SubElement(signed_info, f"{{{DS_NS}}}SignatureMethod", Algorithm=SIG_RSA_SHA512)

    for uri, data in sorted(file_entries.items()):
        ref = etree.SubElement(signed_info, f"{{{DS_NS}}}Reference", URI=uri)
        etree.SubElement(ref, f"{{{DS_NS}}}DigestMethod", Algorithm=DIGEST_SHA512)
        dv = etree.SubElement(ref, f"{{{DS_NS}}}DigestValue")
        dv.text = b64_sha512(data)

    ref_prop = etree.SubElement(signed_info, f"{{{DS_NS}}}Reference", URI="#prop")
    transforms = etree.SubElement(ref_prop, f"{{{DS_NS}}}Transforms")
    etree.SubElement(transforms, f"{{{DS_NS}}}Transform", Algorithm=C14N_11)
    etree.SubElement(ref_prop, f"{{{DS_NS}}}DigestMethod", Algorithm=DIGEST_SHA512)
    dv_prop = etree.SubElement(ref_prop, f"{{{DS_NS}}}DigestValue")
    dv_prop.text = prop_digest

    si_bytes = exc_c14n(signed_info)
    sig_bytes = key.sign(si_bytes, padding.PKCS1v15(), hashes.SHA512())

    sig_val = etree.SubElement(root, f"{{{DS_NS}}}SignatureValue")
    sig_val.text = base64.b64encode(sig_bytes).decode("ascii")

    key_info = etree.SubElement(root, f"{{{DS_NS}}}KeyInfo")
    x509_data = etree.SubElement(key_info, f"{{{DS_NS}}}X509Data")
    for c in certs:
        x509_cert = etree.SubElement(x509_data, f"{{{DS_NS}}}X509Certificate")
        b64 = base64.b64encode(c.public_bytes(serialization.Encoding.DER)).decode("ascii")
        lines = [b64[i:i+76] for i in range(0, len(b64), 76)]
        x509_cert.text = "\n" + "\n".join(lines) + "\n"

    root.append(obj)
    return etree.tostring(root, xml_declaration=False, encoding="UTF-8")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("input_wgt", help="Unsigned .wgt path")
    ap.add_argument("output_wgt", help="Signed .wgt output path")
    ap.add_argument("--cert-dir", required=True, help="Directory with author.p12, distributor.p12, password.txt")
    ap.add_argument("--distributor-root", default=None, help="Optional root CA PEM to append to signature1.xml")
    ap.add_argument("--identifier", default="", help="Signature identifier")
    args = ap.parse_args()

    pw_path = os.path.join(args.cert_dir, "password.txt")
    with open(pw_path, "rb") as f:
        password = f.read().strip()

    author_p12 = os.path.join(args.cert_dir, "author.p12")
    dist_p12 = os.path.join(args.cert_dir, "distributor.p12")

    entries = {}
    with zipfile.ZipFile(args.input_wgt, "r") as zin:
        for info in zin.infolist():
            if info.is_dir():
                continue
            if info.filename in ("author-signature.xml", "signature1.xml"):
                continue
            entries[info.filename] = zin.read(info.filename)

    extra_dist = []
    if args.distributor_root:
        from cryptography import x509
        with open(args.distributor_root, "rb") as f:
            extra_dist.append(x509.load_pem_x509_certificate(f.read()))

    author_sig = build_signature(
        "AuthorSignature", ROLE_AUTHOR, args.identifier, entries, author_p12, password
    )
    dist_entries = dict(entries)
    dist_entries["author-signature.xml"] = author_sig
    dist_sig = build_signature(
        "DistributorSignature", ROLE_DISTRIBUTOR, args.identifier, dist_entries, dist_p12, password, extra_dist
    )

    os.makedirs(os.path.dirname(os.path.abspath(args.output_wgt)), exist_ok=True)
    with zipfile.ZipFile(args.output_wgt, "w", compression=zipfile.ZIP_DEFLATED) as zout:
        for name, data in entries.items():
            zout.writestr(name, data)
        zout.writestr("author-signature.xml", author_sig)
        zout.writestr("signature1.xml", dist_sig)

    print(f"Signed {args.output_wgt} ({os.path.getsize(args.output_wgt)} bytes)")


if __name__ == "__main__":
    main()
