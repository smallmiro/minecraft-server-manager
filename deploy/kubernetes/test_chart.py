"""Offline contract for the existing-cluster package. Run from this directory."""
import subprocess
import unittest

import yaml


def render(*args):
    result = subprocess.run(["helm", "template", "lab", "./chart", *args],
                            check=True, capture_output=True, text=True)
    return {(r["kind"], r["metadata"]["namespace"], r["metadata"]["name"]): r
            for r in yaml.safe_load_all(result.stdout) if r}


def pod(items, namespace, name):
    return items["Deployment", namespace, name]["spec"]["template"]["spec"]


def environment(container):
    return {item["name"]: item.get("value", item.get("valueFrom")) for item in container["env"]}


class ChartContract(unittest.TestCase):
    def test_archive_service(self):
        items = render("--set", "namespaces.control=ctl,namespaces.servers=games")
        archive = items["PersistentVolumeClaim", "games", "mcctl-archives"]
        self.assertEqual(archive["spec"]["accessModes"], ["ReadWriteMany"])
        self.assertEqual(archive["metadata"]["labels"]["io.mcctl.role"], "archives")
        api = environment(pod(items, "ctl", "mcctl-api")["containers"][0])
        self.assertEqual(api["MCCTL_ARCHIVE_CLAIM"], "mcctl-archives")
        self.assertEqual(api["MCCTL_MAP_ORIGIN"], "http://mcctl-maps.games:8080")
        viewer = pod(items, "games", "mcctl-maps")
        self.assertFalse(viewer["automountServiceAccountToken"])
        mount = viewer["containers"][0]["volumeMounts"][0]
        self.assertEqual(mount["subPath"], "maps")
        self.assertTrue(mount["readOnly"])

    def test_boundaries(self):
        items = render("--set", "namespaces.control=ctl,namespaces.console=web,namespaces.servers=games")
        self.assertFalse(any("playit" in name or "tailscale" in name for _, _, name in items))
        self.assertEqual({ns for _, ns, _ in items}, {"ctl", "web", "games"})
        web = pod(items, "web", "mcctl-console")
        api = pod(items, "ctl", "mcctl-api")
        router = pod(items, "ctl", "mc-router")
        self.assertFalse(web["automountServiceAccountToken"])
        self.assertNotEqual(api["serviceAccountName"], router["serviceAccountName"])
        self.assertEqual(environment(router["containers"][0])["KUBE_NAMESPACE"], "games")
        self.assertEqual(environment(api["containers"][0])["MCCTL_SERVER_NAMESPACE"], "games")
        self.assertEqual(environment(web["containers"][0])["MCCTL_API_URL"], "http://mcctl-api.ctl:5001")
        self.assertEqual(web["initContainers"][0]["command"], ["node", "bin/bootstrap.mjs"])
        for spec, namespace, claim in [(web, "web", "mcctl-auth"), (api, "ctl", "mcctl-state")]:
            self.assertEqual([v["persistentVolumeClaim"]["claimName"] for v in spec["volumes"]
                              if "persistentVolumeClaim" in v], [claim])
            pvc = items["PersistentVolumeClaim", namespace, claim]
            self.assertEqual(pvc["spec"]["accessModes"], ["ReadWriteOnce"])
            self.assertEqual(pvc["metadata"]["annotations"]["helm.sh/resource-policy"], "keep")
        for spec in [web, api, router]:
            self.assertIn("readinessProbe", spec["containers"][0])
        self.assertEqual(items["Service", "ctl", "mc-router"]["spec"]["ports"][0]["port"], 25565)
        self.assertFalse(any(kind in ("ClusterRole", "ClusterRoleBinding", "Secret", "Namespace") for kind, _, _ in items))
        for name in ["mc-router", "mcctl-api"]:
            subject, = items["RoleBinding", "games", name]["subjects"]
            self.assertEqual(subject, dict(kind="ServiceAccount", namespace="ctl", name=name))
        rules = items["Role", "games", "mc-router"]["rules"]
        writes = [r for r in rules if set(r["verbs"]) - {"get", "list", "watch"}]
        self.assertEqual([r["resources"] for r in writes], [["statefulsets/scale"]])
        self.assertTrue(all("delete" not in r["verbs"] for r in items["Role", "games", "mcctl-api"]["rules"]
                            if "persistentvolumeclaims" in r["resources"]))

    def test_agents_and_ingress(self):
        items = render("--set", "playit.enabled=true,tailscale.enabled=true,router.address=192.0.2.7",
                       "--set", "management.ingress=true,management.apiUrl=https://api.example.org,management.consoleUrl=https://console.example.org")
        agent = pod(items, "mc-control", "playit-agent")
        self.assertEqual(len(agent["containers"]), 2)
        self.assertIn("mc-router:25565", str(agent["containers"][1]))
        self.assertIn("SECRET_KEY_FILE", environment(agent["containers"][0]))
        self.assertFalse(agent["automountServiceAccountToken"])
        self.assertIn("mc-router:25565", items["ConfigMap", "mc-control", "tailscale"]["data"]["serve.json"])
        self.assertEqual(items["Ingress", "mc-control", "mcctl-api"]["spec"]["rules"][0]["host"], "api.example.org")
        self.assertEqual(items["Service", "mc-control", "mc-router"]["metadata"]["annotations"]["metallb.io/loadBalancerIPs"], "192.0.2.7")

    def test_invalid_values(self):
        for value in ["namespaces.control=mc-console", "namespaces.servers=Bad", "namespaces.console=",
                      "management.ingress=true", "storage.className=", "router.domain=localhost:1234"]:
            with self.subTest(value=value), self.assertRaises(subprocess.CalledProcessError):
                render("--set", value)


if __name__ == "__main__":
    unittest.main()
