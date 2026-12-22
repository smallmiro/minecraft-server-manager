import unittest
from stage import manifests


class Staging(unittest.TestCase):
    def test_unpublished_while_writable(self):
        pvc, pod = manifests('games', 'compose-copy', 'longhorn', '2Gi')
        self.assertEqual(pvc['metadata']['namespace'], 'games')
        self.assertNotEqual(pvc['metadata']['labels']['io.mcctl.role'], 'migration-source')
        self.assertEqual(pvc['spec']['accessModes'], ['ReadWriteOnce'])
        self.assertFalse(pod['spec']['automountServiceAccountToken'])
        self.assertEqual(pod['spec']['volumes'][0]['persistentVolumeClaim']['claimName'], 'compose-copy')
        self.assertEqual(pod['spec']['securityContext']['runAsUser'], 1000)
