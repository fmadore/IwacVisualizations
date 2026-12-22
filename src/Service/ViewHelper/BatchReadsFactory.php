<?php
declare(strict_types=1);

namespace IwacVisualizations\Service\ViewHelper;

use IwacVisualizations\View\Helper\BatchReads;
use Laminas\ServiceManager\Factory\FactoryInterface;
use Psr\Container\ContainerInterface;

class BatchReadsFactory implements FactoryInterface
{
    public function __invoke(ContainerInterface $services, $requestedName, ?array $options = null)
    {
        return new BatchReads($services->get('Omeka\EntityManager'), $services->get('Omeka\ApiAdapterManager'));
    }
}
