"""Adresse fictive de la source : aucun test ne doit dépendre de la vraie."""
import os

os.environ["COLLECTOR_SOURCE_URL"] = "https://www.example.test/fr/programme-du-jour"
