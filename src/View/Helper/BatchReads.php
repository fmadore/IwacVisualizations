<?php
declare(strict_types=1);

namespace IwacVisualizations\View\Helper;

use Doctrine\ORM\EntityManager;
use Laminas\View\Helper\AbstractHelper;
use Omeka\Api\Adapter\Manager as AdapterManager;

/**
 * The few database reads the API and its representations make one row at a
 * time, each done here in one query.
 *
 * Nothing is cached between requests: the entities land in this request's
 * entity manager, and the representations then find them there. Omeka's
 * visibility filters apply to these queries as to its own, so a page shows
 * exactly what it would have shown without them, private items included.
 */
class BatchReads extends AbstractHelper
{
    private EntityManager $entityManager;
    private AdapterManager $adapters;

    public function __construct(EntityManager $entityManager, AdapterManager $adapters)
    {
        $this->entityManager = $entityManager;
        $this->adapters = $adapters;
    }

    public function __invoke(): self
    {
        return $this;
    }

    /**
     * The values of these items, and the resources those values link to:
     * three queries, where a source card costs one for its item's values and
     * one for every linked author, newspaper and subject.
     *
     * @param int[] $ids
     */
    public function itemValues(array $ids): void
    {
        if (!$ids) {
            return;
        }
        // First the linked resources. Doctrine loads a value's link while it
        // builds the value, one query each, unless the resource is there.
        $linked = $this->entityManager->createQuery(
            'SELECT DISTINCT IDENTITY(v.valueResource) FROM Omeka\Entity\Value v'
            . ' WHERE v.resource IN (:ids) AND v.valueResource IS NOT NULL'
        )->setParameter('ids', $ids)->getSingleColumnResult();
        if ($linked) {
            $this->entityManager->createQuery('SELECT r FROM Omeka\Entity\Resource r WHERE r.id IN (:ids)')
                ->setParameter('ids', $linked)->getResult();
        }
        $this->entityManager->createQuery(
            'SELECT i, v FROM Omeka\Entity\Item i LEFT JOIN i.values v WHERE i.id IN (:ids)'
        )->setParameter('ids', $ids)->getResult();
    }

    /**
     * The ids of the readable items carrying any of `$identifiers` as a
     * `dcterms:identifier` value, by that value lower-cased (the database
     * compares without case); the lowest id where two items share one.
     *
     * Not an API search. That takes one row per identifier, and Omeka joins
     * the values table once per row (always before 4.1; since then, whenever
     * a row names the property by its term). Ten identifiers ran for minutes
     * on 20,000 items, and past MySQL's 61 tables the query is an error.
     *
     * @param string[] $identifiers
     * @return array<string, int>
     */
    public function itemIdsByIdentifier(array $identifiers): array
    {
        if (!$identifiers) {
            return [];
        }
        $rows = $this->entityManager->createQuery(
            'SELECT i.id, v.value FROM Omeka\Entity\Item i JOIN i.values v JOIN v.property p JOIN p.vocabulary o'
            . " WHERE v.value IN (:identifiers) AND p.localName = 'identifier' AND o.prefix = 'dcterms'"
            . ' ORDER BY i.id DESC'
        )->setParameter('identifiers', $identifiers)->getScalarResult();
        $ids = [];
        foreach ($rows as $row) {
            $ids[strtolower(trim((string) $row['value']))] = (int) $row['id'];
        }
        return $ids;
    }

    /**
     * The pages of a site holding a block of one of these layouts, with all
     * their blocks, in one query.
     *
     * @param string[] $layouts
     * @return \Omeka\Api\Representation\SitePageRepresentation[]
     */
    public function pagesWithBlocks(int $siteId, array $layouts): array
    {
        $pages = $this->entityManager->createQuery(
            'SELECT p, b FROM Omeka\Entity\SitePage p JOIN p.blocks b WHERE p.site = :site AND p.id IN ('
            . 'SELECT IDENTITY(x.page) FROM Omeka\Entity\SitePageBlock x WHERE x.layout IN (:layouts)) ORDER BY p.id'
        )->setParameter('site', $siteId)->setParameter('layouts', $layouts)->getResult();
        $adapter = $this->adapters->get('site_pages');
        return array_map(static fn($page) => $adapter->getRepresentation($page), $pages);
    }
}
